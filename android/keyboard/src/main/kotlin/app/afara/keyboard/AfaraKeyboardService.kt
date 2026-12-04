package app.afara.keyboard

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.text.InputType
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import app.afara.sdk.Afara
import app.afara.sdk.AfaraException
import app.afara.sdk.AfaraLanguages
import app.afara.sdk.AfaraDictation
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The Afara keyboard.
 *
 * Translate mode (default): typed text stays in the keyboard's own buffer, the
 * strip above the keys shows the translation, and Insert puts it in the app.
 * Private fields (passwords, numbers, incognito) skip translation and the mic.
 */
class AfaraKeyboardService : InputMethodService() {

    private val scope = CoroutineScope(
        SupervisorJob() + Dispatchers.Main + CoroutineExceptionHandler { _, _ ->
            if (::info.isInitialized) info.text = "Something went wrong. Try again."
        },
    )
    private lateinit var prefs: Prefs
    private var afara: Afara? = null
    private var afaraConfig = ""

    // Settings for the current field
    private var source = "auto"
    private var targets: List<String> = emptyList()
    private var style = "natural"
    private var privateField = false
    private var translateOn = true

    // Typing state
    private val buffer = StringBuilder()
    private var results: Map<String, String> = emptyMap()
    private var draft: String? = null
    private var selected = 0
    private var detected: String? = null
    private var translateJob: Job? = null
    private var shift = false
    private var symbols = false

    // Dictation state
    private var recognizer: SpeechRecognizer? = null
    private var stream: AfaraDictation? = null
    private var listening = false
    private var lastDraftAt = 0L

    // Views
    private lateinit var root: LinearLayout
    private lateinit var info: TextView
    private lateinit var tabs: LinearLayout
    private lateinit var output: TextView
    private lateinit var actions: LinearLayout
    private lateinit var keys: LinearLayout

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
    }

    override fun onDestroy() {
        cancelListening()
        scope.cancel()
        afara?.close()
        super.onDestroy()
    }

    // ---------------------------------------------------------------- setup

    private fun engine(): Afara {
        val config = "${prefs.serverUrl}|${prefs.apiKey}"
        val current = afara
        if (current != null && config == afaraConfig) return current
        current?.close()
        val created = Afara(prefs.serverUrl, prefs.apiKey.ifBlank { null })
        afara = created
        afaraConfig = config
        return created
    }

    override fun onCreateInputView(): View {
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BG)
            setPadding(dp(4), dp(4), dp(4), dp(6))
        }
        info = TextView(this).apply {
            setTextColor(MUTED)
            textSize = 12f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.START
            setPadding(dp(6), 0, dp(6), dp(2))
        }
        tabs = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val tabScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(tabs)
        }
        output = TextView(this).apply {
            setTextColor(TEXT)
            textSize = 16f
            maxLines = 3
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(6), dp(4), dp(6), dp(4))
            minHeight = dp(40)
        }
        actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        keys = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        root.addView(info)
        root.addView(tabScroll)
        root.addView(output)
        root.addView(actions)
        root.addView(keys)
        renderAll()
        return root
    }

    override fun onStartInputView(editorInfo: EditorInfo, restarting: Boolean) {
        super.onStartInputView(editorInfo, restarting)
        source = prefs.source
        targets = prefs.targets.ifEmpty { listOf("en") }
        style = prefs.style
        privateField = isPrivate(editorInfo)
        if (!restarting) clearBuffer()
        selected = selected.coerceIn(0, targets.size - 1)
        shift = false
        symbols = false
        if (::root.isInitialized) renderAll()
    }

    override fun onFinishInputView(finishingInput: Boolean) {
        cancelListening()
        clearBuffer()
        super.onFinishInputView(finishingInput)
    }

    private fun isPrivate(ei: EditorInfo): Boolean {
        val cls = ei.inputType and InputType.TYPE_MASK_CLASS
        val variation = ei.inputType and InputType.TYPE_MASK_VARIATION
        if (cls == InputType.TYPE_CLASS_TEXT && variation in PASSWORD_VARIATIONS) return true
        if (cls == InputType.TYPE_CLASS_NUMBER && variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD) return true
        if (cls == InputType.TYPE_CLASS_NUMBER || cls == InputType.TYPE_CLASS_PHONE || cls == InputType.TYPE_CLASS_DATETIME) return true
        return ei.imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING != 0
    }

    private val translating get() = translateOn && !privateField

    // ---------------------------------------------------------------- rendering

    private fun renderAll() {
        renderStrip()
        renderKeys()
    }

    private fun renderStrip() {
        if (!::root.isInitialized) return
        tabs.removeAllViews()
        actions.removeAllViews()
        if (!translating) {
            info.text = if (privateField) "Private field: typing goes straight in, nothing is translated." else "Translation is off."
            output.text = ""
            if (!privateField) actions.addView(actionButton("Translation on") { translateOn = true; renderAll() })
            return
        }
        val from = if (source == "auto") (detected?.let { "From ${AfaraLanguages.name(it)}" } ?: "Detect language") else "From ${AfaraLanguages.name(source)}"
        info.text = if (buffer.isEmpty()) "$from  ·  type or tap the mic" else "$from: $buffer"
        targets.forEachIndexed { i, code ->
            tabs.addView(TextView(this).apply {
                text = code.uppercase()
                textSize = 13f
                setTypeface(typeface, if (i == selected) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(if (i == selected) Color.WHITE else TEXT)
                background = pill(if (i == selected) ACCENT else KEY)
                setPadding(dp(12), dp(4), dp(12), dp(4))
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) }
                contentDescription = AfaraLanguages.name(code)
                setOnClickListener {
                    selected = i
                    renderStrip()
                }
            })
        }
        val code = targets.getOrNull(selected)
        val committed = code?.let { results[it] }.orEmpty()
        val d = draft
        if (d != null && listening) {
            output.text = if (committed.isEmpty()) d else committed + joiner(code) + d
            output.setTextColor(MUTED)
        } else {
            output.text = committed
            output.setTextColor(TEXT)
        }
        actions.addView(actionButton("Insert") { insertSelected() })
        actions.addView(actionButton("All") { insertAll() })
        actions.addView(actionButton("Original") { insertOriginal() })
        actions.addView(actionButton("Check") { check() })
        actions.addView(actionButton("Off") { translateOn = false; clearBuffer(); renderAll() })
    }

    private fun renderKeys() {
        if (!::root.isInitialized) return
        keys.removeAllViews()
        val rows = mutableListOf<List<String>>()
        if (symbols) {
            rows += listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "0")
            rows += listOf("@", "#", "₦", "&", "-", "+", "(", ")", "/", "%")
            rows += listOf("*", "\"", "'", ":", ";", "!", "?", ",", KEY_BACK)
            rows += listOf(KEY_ABC, KEY_GLOBE, KEY_MIC, KEY_SPACE, ".", KEY_ENTER)
        } else {
            if (source == "yo" && translating) {
                rows += listOf("ẹ", "ọ", "ṣ", "à", "á", "è", "é")
                rows += listOf("ì", "í", "ò", "ó", "ù", "ú", "ń")
            }
            rows += "qwertyuiop".map { it.toString() }
            rows += "asdfghjkl".map { it.toString() }
            rows += listOf(KEY_SHIFT) + "zxcvbnm".map { it.toString() } + KEY_BACK
            rows += listOf(KEY_123, KEY_GLOBE, KEY_MIC, KEY_SPACE, ".", KEY_ENTER)
        }
        for (row in rows) {
            val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (label in row) line.addView(keyView(label))
            keys.addView(line, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(46)))
        }
    }

    private fun keyView(label: String): View {
        val weight = when (label) {
            KEY_SPACE -> 4f
            KEY_SHIFT, KEY_BACK, KEY_ENTER, KEY_123, KEY_ABC -> 1.5f
            else -> 1f
        }
        val shown = when {
            label == KEY_MIC && listening -> "■"
            label == KEY_SPACE -> "space"
            label.length == 1 && shift && !symbols -> label.uppercase()
            else -> label
        }
        return Button(this).apply {
            text = shown
            isAllCaps = false
            textSize = if (label.length == 1) 19f else 14f
            setTextColor(if (label == KEY_MIC) Color.WHITE else TEXT)
            background = pill(
                when {
                    label == KEY_MIC && listening -> DANGER
                    label == KEY_MIC -> ACCENT
                    label == KEY_SHIFT && shift -> KEY_ON
                    else -> KEY
                },
                radius = 8,
            )
            setPadding(0, 0, 0, 0)
            minWidth = 0
            minimumWidth = 0
            minHeight = 0
            minimumHeight = 0
            contentDescription = when (label) {
                KEY_BACK -> "Delete"
                KEY_SHIFT -> "Shift"
                KEY_ENTER -> "Enter"
                KEY_GLOBE -> "Next keyboard"
                KEY_MIC -> if (listening) "Stop dictation" else "Dictate"
                KEY_SPACE -> "Space"
                else -> shown
            }
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
                setMargins(dp(2), dp(3), dp(2), dp(3))
            }
            setOnClickListener { onKey(label) }
            if (label == KEY_BACK) {
                setOnLongClickListener {
                    if (translating && buffer.isNotEmpty()) clearBuffer() else repeat(10) { sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL) }
                    renderStrip()
                    true
                }
            }
        }
    }

    private fun actionButton(label: String, onClick: () -> Unit): View = TextView(this).apply {
        text = label
        textSize = 13f
        setTextColor(TEXT)
        gravity = Gravity.CENTER
        background = pill(KEY)
        setPadding(dp(10), dp(6), dp(10), dp(6))
        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), dp(2), dp(2), dp(4)) }
        setOnClickListener { onClick() }
    }

    // ---------------------------------------------------------------- keys

    private fun onKey(label: String) {
        when (label) {
            KEY_SHIFT -> { shift = !shift; renderKeys() }
            KEY_123 -> { symbols = true; renderKeys() }
            KEY_ABC -> { symbols = false; renderKeys() }
            KEY_GLOBE -> switchToNextInputMethod(false)
            KEY_MIC -> if (listening) stopListening() else startListening()
            KEY_BACK -> backspace()
            KEY_ENTER -> enter()
            KEY_SPACE -> type(" ")
            else -> {
                type(if (shift && !symbols) label.uppercase() else label)
                if (shift) { shift = false; renderKeys() }
            }
        }
    }

    private fun type(s: String) {
        if (!translating) {
            currentInputConnection?.commitText(s, 1)
            return
        }
        buffer.append(s)
        onBufferChanged()
    }

    private fun backspace() {
        if (translating && buffer.isNotEmpty()) {
            val end = buffer.length
            val start = if (end >= 2 && Character.isSurrogatePair(buffer[end - 2], buffer[end - 1])) end - 2 else end - 1
            buffer.delete(start, end)
            onBufferChanged()
        } else {
            sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL)
        }
    }

    private fun enter() {
        if (translating && buffer.isNotEmpty()) {
            insertSelected()
            return
        }
        if (!sendDefaultEditorAction(true)) sendKeyChar('\n')
    }

    // ---------------------------------------------------------------- translation

    private fun onBufferChanged() {
        translateJob?.cancel()
        renderStrip()
        val text = buffer.toString().trim()
        if (text.isEmpty()) {
            results = emptyMap()
            renderStrip()
            return
        }
        val wait = if (text.last() in ".!?。！？") 0L else 600L
        translateJob = scope.launch {
            delay(wait)
            try {
                val r = engine().translate(text, targets, source, style)
                if (buffer.toString().trim() != text) return@launch // the user kept typing
                results = r.out
                detected = r.source
                renderStrip()
                if (r.missing.isNotEmpty()) info.text = "No model yet for ${r.missing.joinToString { AfaraLanguages.name(it) }}."
            } catch (e: AfaraException) {
                info.text = e.message
            } catch (e: IllegalArgumentException) {
                info.text = e.message
            }
        }
    }

    private fun insertSelected() {
        val code = targets.getOrNull(selected) ?: return
        val text = results[code]
        if (text.isNullOrEmpty()) {
            info.text = if (buffer.isEmpty()) "Nothing to insert yet." else "Translating... try again in a moment."
            return
        }
        currentInputConnection?.commitText(text, 1)
        clearBuffer()
        renderStrip()
    }

    private fun insertAll() {
        val parts = targets.mapNotNull { code -> results[code]?.let { "${AfaraLanguages.name(code)}: $it" } }
        if (parts.isEmpty()) return
        currentInputConnection?.commitText(parts.joinToString("\n"), 1)
        clearBuffer()
        renderStrip()
    }

    private fun insertOriginal() {
        if (buffer.isEmpty()) return
        currentInputConnection?.commitText(buffer.toString(), 1)
        clearBuffer()
        renderStrip()
    }

    private fun check() {
        val code = targets.getOrNull(selected) ?: return
        val text = results[code] ?: return
        val back = if (source == "auto") detected else source
        if (back == null || back == code) return
        scope.launch {
            try {
                val r = engine().backtranslate(text, code, back)
                info.text = "Back in ${AfaraLanguages.name(back)}: $r"
            } catch (e: AfaraException) {
                info.text = e.message
            }
        }
    }

    private fun clearBuffer() {
        translateJob?.cancel()
        buffer.setLength(0)
        results = emptyMap()
        draft = null
    }

    private fun joiner(code: String?): String = if (code != null && code in AfaraLanguages.NO_SPACE) "" else " "

    // ---------------------------------------------------------------- dictation

    private fun hasMic(): Boolean = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun startListening() {
        if (privateField) return
        if (!hasMic()) {
            info.text = "Allow the microphone in Afara settings."
            startActivity(Intent(this, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        translateOn = true
        clearBuffer()
        val locale = AfaraLanguages.SPEECH_LOCALES[source]
        if (source != "auto" && locale != null && SpeechRecognizer.isRecognitionAvailable(this)) {
            startPhoneRecognizer(locale)
        } else {
            startServerStream()
        }
    }

    /** User tapped stop: finish the phrase in progress, then stop. */
    private fun stopListening() {
        listening = false
        draft = null
        recognizer?.stopListening() // onResults/onError will insert the last phrase and release it
        stream?.stop()
        stream = null
        if (::root.isInitialized) renderAll()
    }

    /** Leaving the field: stop at once and insert nothing more. */
    private fun cancelListening() {
        listening = false
        draft = null
        releaseRecognizer()
        stream?.cancel()
        stream = null
    }

    private fun releaseRecognizer() {
        recognizer?.let {
            it.cancel()
            it.destroy()
        }
        recognizer = null
    }

    /** The phone's own recognizer: free, and offline where the language pack is installed. */
    private fun startPhoneRecognizer(locale: String) {
        releaseRecognizer()
        val rec = SpeechRecognizer.createSpeechRecognizer(this)
        recognizer = rec
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        rec.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) { info.text = "Listening... speak now." }
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}

            override fun onPartialResults(partialResults: Bundle?) {
                val said = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
                val now = System.currentTimeMillis()
                val first = targets.firstOrNull()
                if (said.isNullOrEmpty() || first == null || now - lastDraftAt < 700) return
                lastDraftAt = now
                scope.launch {
                    try {
                        val r = engine().translate(said, listOf(first), source, style)
                        if (listening) {
                            draft = r.out[first]
                            renderStrip()
                        }
                    } catch (_: Exception) {
                    }
                }
            }

            override fun onResults(results: Bundle?) {
                if (recognizer !== rec) return
                val said = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
                if (!said.isNullOrEmpty()) commitDictated(said)
                if (listening) rec.startListening(intent) else releaseRecognizer() // keep going until the user taps stop
            }

            override fun onError(error: Int) {
                if (recognizer !== rec) return
                if (!listening) {
                    releaseRecognizer()
                    return
                }
                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    rec.startListening(intent)
                    return
                }
                val message = when (error) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Allow the microphone in Afara settings."
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "The phone's speech service needs a connection."
                    else -> "Dictation stopped (error $error)."
                }
                cancelListening()
                renderAll()
                info.text = message
            }
        })
        listening = true
        renderAll()
        rec.startListening(intent)
    }

    /** Translates a finished phrase and inserts the selected language into the app. */
    private fun commitDictated(said: String) {
        val field = currentInputEditorInfo?.fieldId
        scope.launch {
            try {
                val r = engine().translate(said, targets, source, style)
                if (currentInputEditorInfo?.fieldId == field) commitPhrase(r.source, said, r.out)
            } catch (e: AfaraException) {
                info.text = e.message
            }
        }
    }

    private fun commitPhrase(lang: String, said: String, out: Map<String, String>) {
        val code = targets.getOrNull(selected) ?: return
        val text = out[code] ?: return
        currentInputConnection?.commitText(text + joiner(code), 1)
        results = out
        detected = lang
        draft = null
        info.text = "Heard: $said"
        renderStrip()
    }

    /** Afara server dictation, for languages the phone cannot recognise (for example Yoruba). */
    private fun startServerStream() {
        val field = currentInputEditorInfo?.fieldId
        val d = AfaraDictation(engine().api, object : AfaraDictation.Listener {
            override fun onReady() { info.text = "Listening... each phrase is translated when you pause." }

            override fun onPending(count: Int) {
                draft = if (count > 0) "…" else null
                renderStrip()
            }

            override fun onPhrase(lang: String?, text: String, out: Map<String, String>, missing: List<String>) {
                if (currentInputEditorInfo?.fieldId != field) return
                commitPhrase(lang ?: detected ?: source, text, out)
                if (missing.isNotEmpty()) info.text = "No model yet for ${missing.joinToString { AfaraLanguages.name(it) }}."
            }

            override fun onCommand(name: String) {
                when (name) {
                    "new_line" -> currentInputConnection?.commitText("\n", 1)
                    "full_stop" -> currentInputConnection?.commitText(".", 1)
                    "delete_that" -> sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL)
                }
            }

            override fun onError(code: String, message: String) {
                info.text = message
            }

            override fun onDone() {
                if (stream != null) {
                    stream = null
                    listening = false
                    draft = null
                    renderAll()
                }
            }
        })
        stream = d
        listening = true
        renderAll()
        d.start(source, targets)
    }

    // ---------------------------------------------------------------- helpers

    private fun dp(v: Int): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun pill(color: Int, radius: Int = 16) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
    }

    companion object {
        private const val KEY_SHIFT = "⇧"
        private const val KEY_BACK = "⌫"
        private const val KEY_ENTER = "⏎"
        private const val KEY_SPACE = "␣"
        private const val KEY_123 = "123"
        private const val KEY_ABC = "ABC"
        private const val KEY_GLOBE = "🌐"
        private const val KEY_MIC = "🎤"

        private val PASSWORD_VARIATIONS = setOf(
            InputType.TYPE_TEXT_VARIATION_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD,
        )

        private val BG = Color.parseColor("#0F1B2D")
        private val KEY = Color.parseColor("#22324A")
        private val KEY_ON = Color.parseColor("#3B5277")
        private val TEXT = Color.parseColor("#F1F4F9")
        private val MUTED = Color.parseColor("#9AA7BA")
        private val ACCENT = Color.parseColor("#1F7A8C")
        private val DANGER = Color.parseColor("#B3261E")
    }
}
