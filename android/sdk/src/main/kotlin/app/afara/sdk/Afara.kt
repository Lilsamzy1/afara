package app.afara.sdk

import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentificationOptions
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.tasks.await
import java.io.Closeable
import java.util.concurrent.ConcurrentHashMap

/**
 * Afara SDK entry point.
 *
 * Translation runs on the phone first (ML Kit, free and offline once a language
 * pack is downloaded) and uses the Afara server for everything else, such as
 * Yoruba or a language pack that is not downloaded yet.
 *
 * ```
 * val afara = Afara(serverUrl = "https://your-afara-server", apiKey = null)
 * val result = afara.translate("Je veux aider", targets = listOf("en", "es", "yo"))
 * result.out["yo"]
 * ```
 */
class Afara(serverUrl: String, apiKey: String? = null) : Closeable {

    /** Where each translation came from. */
    enum class Via { DEVICE, SERVER, SAME }

    data class Result(
        val source: String,
        /** Target code -> text, in the order the targets were given. */
        val out: Map<String, String>,
        val via: Map<String, Via>,
        /** Targets no model could serve. */
        val missing: List<String>,
    )

    val api = AfaraApi(serverUrl, apiKey)

    private val translators = ConcurrentHashMap<String, Translator>()
    private val downloading = ConcurrentHashMap.newKeySet<String>()
    private val modelManager = RemoteModelManager.getInstance()
    private val languageId = LanguageIdentification.getClient(
        LanguageIdentificationOptions.Builder().setConfidenceThreshold(0.6f).build(),
    )

    /** Detects the language of [text]: on the phone first, then the server. */
    suspend fun detect(text: String): String {
        detectOnDevice(text)?.let { return it }
        return AfaraLanguages.base(api.detect(text))
    }

    private suspend fun detectOnDevice(text: String): String? = try {
        val tag = languageId.identifyLanguage(text).await()
        if (tag == "und") null else AfaraLanguages.base(tag).takeIf { AfaraLanguages.isSupported(it) }
    } catch (e: Exception) {
        null
    }

    /**
     * Translates [text] into up to 5 [targets]. [source] is a language code or "auto".
     * @throws AfaraException when the server is needed and fails.
     */
    suspend fun translate(text: String, targets: List<String>, source: String = "auto", style: String = "natural"): Result {
        require(targets.size in 1..AfaraLanguages.MAX_TARGETS) { "Choose 1 to ${AfaraLanguages.MAX_TARGETS} target languages." }
        require(targets.toSet().size == targets.size) { "Target languages must not repeat." }
        val src = if (source == "auto") detect(text) else source

        val local: List<Pair<String, String?>> = coroutineScope {
            targets.map { t ->
                async { t to (if (t == src) text else onDevice(text, src, t)) }
            }.awaitAll()
        }
        val out = HashMap<String, String>()
        val via = HashMap<String, Via>()
        for ((t, value) in local) {
            if (value != null) {
                out[t] = value
                via[t] = if (t == src) Via.SAME else Via.DEVICE
            }
        }
        val remaining = targets.filter { it !in out }
        var missing = emptyList<String>()
        if (remaining.isNotEmpty()) {
            val r = api.translate(text, src, remaining, style)
            for (t in remaining) {
                r.out[t]?.let {
                    out[t] = it
                    via[t] = Via.SERVER
                }
            }
            missing = r.missing
        }
        val ordered = LinkedHashMap<String, String>()
        for (t in targets) out[t]?.let { ordered[t] = it }
        return Result(src, ordered, via, missing)
    }

    /** Translates [text] from [from] back into [to], to check what a translation says. */
    suspend fun backtranslate(text: String, from: String, to: String): String =
        onDevice(text, from, to) ?: api.backtranslate(text, from, to)

    private suspend fun onDevice(text: String, source: String, target: String): String? {
        val s = TranslateLanguage.fromLanguageTag(source) ?: return null
        val t = TranslateLanguage.fromLanguageTag(target) ?: return null
        if (!modelsReady(s, t)) {
            downloadInBackground(s, t)
            return null
        }
        return try {
            translatorFor(s, t).translate(text).await()
        } catch (e: Exception) {
            null
        }
    }

    private suspend fun modelsReady(s: String, t: String): Boolean = try {
        val have = modelManager.getDownloadedModels(TranslateRemoteModel::class.java).await().map { it.language }.toSet()
        // English is built in; other languages need their pack downloaded.
        (s == TranslateLanguage.ENGLISH || s in have) && (t == TranslateLanguage.ENGLISH || t in have)
    } catch (e: Exception) {
        false
    }

    /** Downloads the language packs on Wi-Fi so the next translation runs on the phone. */
    private fun downloadInBackground(s: String, t: String) {
        val key = "$s>$t"
        if (!downloading.add(key)) return
        translatorFor(s, t)
            .downloadModelIfNeeded(DownloadConditions.Builder().requireWifi().build())
            .addOnCompleteListener { downloading.remove(key) }
    }

    private fun translatorFor(s: String, t: String): Translator =
        translators.getOrPut("$s>$t") {
            Translation.getClient(TranslatorOptions.Builder().setSourceLanguage(s).setTargetLanguage(t).build())
        }

    override fun close() {
        translators.values.forEach { it.close() }
        translators.clear()
        languageId.close()
    }
}
