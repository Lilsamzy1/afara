package app.afara.sdk

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import kotlin.math.sqrt

/**
 * Dictation through the Afara server, for languages the phone cannot recognise
 * itself (for example Yoruba) or when the input language is "auto".
 *
 * Audio is cut into phrases on the phone (a phrase ends at a pause) and each
 * phrase is sent on its own, so it works with any host, including serverless.
 * Needs the RECORD_AUDIO permission. Callbacks run on the main thread.
 */
class AfaraDictation(private val api: AfaraApi, private val listener: Listener) {

    interface Listener {
        fun onReady() {}
        /** [count] phrases are on their way to the server. */
        fun onPending(count: Int) {}
        fun onPhrase(lang: String?, text: String, out: Map<String, String>, missing: List<String>)
        fun onCommand(name: String) {}
        fun onError(code: String, message: String)
        fun onDone() {}
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val phrases = Channel<ByteArray>(Channel.UNLIMITED)
    private var sender: Job? = null
    private var reader: Thread? = null
    private var source = "auto"
    private var targets: List<String> = emptyList()
    private var pending = 0

    @Volatile private var recording = false
    @Volatile private var cancelled = false

    /** Starts listening. Empty [targets] means transcription only (for compose mode). */
    fun start(source: String, targets: List<String>) {
        this.source = source
        this.targets = targets
        sender = scope.launch {
            for (pcm in phrases) {
                if (cancelled) break
                try {
                    val r = api.transcribe(pcm, this@AfaraDictation.source, this@AfaraDictation.targets)
                    if (cancelled) break
                    when {
                        r.command != null -> listener.onCommand(r.command)
                        r.text.isNotEmpty() -> listener.onPhrase(r.lang, r.text, r.out, r.missing)
                    }
                } catch (e: AfaraException) {
                    if (!cancelled) listener.onError(e.code, e.message ?: "Dictation failed.")
                    if (e.code == "voice_limit" || e.code == "no_speech" || e.code == "no_server") stop()
                } finally {
                    pending--
                    if (!cancelled) listener.onPending(pending)
                }
            }
            if (!cancelled) listener.onDone()
        }
        if (startRecording()) listener.onReady()
    }

    /** Stops listening; the phrase in progress is still sent. */
    fun stop() {
        recording = false
    }

    /** Stops at once and drops anything not yet sent. */
    fun cancel() {
        cancelled = true
        recording = false
        phrases.close()
        scope.cancel()
    }

    private fun enqueue(pcm: ByteArray) {
        scope.launch {
            pending++
            listener.onPending(pending)
            phrases.trySend(pcm)
        }
    }

    @SuppressLint("MissingPermission") // The caller checks RECORD_AUDIO before starting.
    private fun startRecording(): Boolean {
        val minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = try {
            if (minBuffer <= 0) null else AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minBuffer, CHUNK_BYTES * 2),
            )
        } catch (e: Exception) {
            null
        }
        if (rec == null || rec.state != AudioRecord.STATE_INITIALIZED) {
            rec?.release()
            listener.onError("mic", "Could not open the microphone.")
            phrases.close()
            return false
        }
        recording = true
        rec.startRecording()
        reader = Thread({
            val cutter = PhraseCutter { enqueue(it) }
            val buf = ByteArray(CHUNK_BYTES)
            while (recording) {
                val n = rec.read(buf, 0, buf.size)
                if (n > 0) cutter.push(buf, n)
            }
            if (!cancelled) cutter.flush()
            try {
                rec.stop()
            } catch (_: IllegalStateException) {
            }
            rec.release()
            // Close after the last phrase is queued, so the sender finishes it and then reports done.
            scope.launch { phrases.close() }
        }, "afara-mic").apply { start() }
        return true
    }

    /** Splits 16 kHz 16-bit PCM into phrases at pauses. Same rules as the web app. */
    private class PhraseCutter(private val onPhrase: (ByteArray) -> Unit) {
        private val audio = ByteArrayOutputStream()
        private var speech = false
        private var silenceMs = 0.0
        private var speechMs = 0.0

        fun push(buf: ByteArray, n: Int) {
            val samples = n / 2
            val frame = SAMPLE_RATE / 50 // 20 ms
            var start = 0
            while (start < samples) {
                val end = minOf(samples, start + frame)
                var sum = 0.0
                for (i in start until end) {
                    val lo = buf[i * 2].toInt() and 0xff
                    val hi = buf[i * 2 + 1].toInt()
                    val s = (hi shl 8) or lo
                    sum += s.toDouble() * s
                }
                val rms = sqrt(sum / (end - start))
                val ms = (end - start) * 1000.0 / SAMPLE_RATE
                if (rms >= SPEECH_RMS) {
                    speech = true
                    silenceMs = 0.0
                } else if (speech) {
                    silenceMs += ms
                }
                if (speech) speechMs += ms
                start = end
            }
            audio.write(buf, 0, samples * 2)
            if (!speech) {
                // Keep only a short lead-in before speech starts.
                val keep = PRE_ROLL_BYTES
                if (audio.size() > keep) {
                    val all = audio.toByteArray()
                    audio.reset()
                    audio.write(all, all.size - keep, keep)
                }
                return
            }
            if (silenceMs >= END_SILENCE_MS || speechMs >= MAX_PHRASE_MS) flush()
        }

        fun flush() {
            val hadSpeech = speech
            val bytes = audio.toByteArray()
            audio.reset()
            speech = false
            silenceMs = 0.0
            speechMs = 0.0
            if (hadSpeech && bytes.isNotEmpty()) onPhrase(bytes)
        }
    }

    companion object {
        const val SAMPLE_RATE = 16_000
        private const val CHUNK_BYTES = 3_200 // 100 ms
        private const val SPEECH_RMS = 600.0
        private const val END_SILENCE_MS = 700.0
        private const val MAX_PHRASE_MS = 12_000.0
        private const val PRE_ROLL_BYTES = SAMPLE_RATE * 2 * 300 / 1000 // 300 ms
    }
}
