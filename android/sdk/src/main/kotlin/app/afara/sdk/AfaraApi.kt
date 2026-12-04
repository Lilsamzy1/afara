package app.afara.sdk

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** An error from Afara, with a stable [code] (for example "rate_limited" or "no_server"). */
class AfaraException(val code: String, message: String) : Exception(message)

/** Thin client for the Afara HTTP API. All calls run on [Dispatchers.IO]. */
class AfaraApi(serverUrl: String, private val apiKey: String? = null) {
    val baseUrl: String = serverUrl.trim().trimEnd('/')

    data class TranslateResponse(val source: String, val out: Map<String, String>, val missing: List<String>)

    suspend fun detect(text: String): String = parse {
        post("/v1/detect", JSONObject().put("text", text)).getString("language")
    }

    suspend fun translate(text: String, source: String, targets: List<String>, style: String = "natural"): TranslateResponse = parse {
        val body = JSONObject()
            .put("text", text)
            .put("source", source)
            .put("targets", JSONArray(targets))
            .put("style", style)
        val res = post("/v1/translate", body)
        val outJson = res.getJSONObject("out")
        val out = LinkedHashMap<String, String>()
        for (key in outJson.keys()) out[key] = outJson.getString(key)
        val missing = mutableListOf<String>()
        res.optJSONObject("errors")?.keys()?.forEach { missing.add(it) }
        TranslateResponse(res.getString("source"), out, missing)
    }

    suspend fun backtranslate(text: String, source: String, target: String): String = parse {
        post("/v1/backtranslate", JSONObject().put("text", text).put("source", source).put("target", target)).getString("text")
    }

    suspend fun compose(instruction: String, source: String, targets: List<String>, style: String = "natural"): Pair<String, TranslateResponse> = parse {
        val body = JSONObject()
            .put("instruction", instruction)
            .put("source", source)
            .put("targets", JSONArray(targets))
            .put("style", style)
        val res = post("/v1/compose", body)
        val outJson = res.getJSONObject("out")
        val out = LinkedHashMap<String, String>()
        for (key in outJson.keys()) out[key] = outJson.getString(key)
        val missing = mutableListOf<String>()
        res.optJSONObject("errors")?.keys()?.forEach { missing.add(it) }
        res.getString("draft") to TranslateResponse(res.getString("source"), out, missing)
    }

    data class Phrase(
        val lang: String?,
        val text: String,
        val out: Map<String, String>,
        val command: String?,
        val missing: List<String>,
    )

    /**
     * Sends one spoken phrase (16 kHz, 16-bit mono PCM) for speech-to-text and,
     * when [targets] is not empty, translation into each target.
     */
    suspend fun transcribe(pcm: ByteArray, source: String, targets: List<String>): Phrase = parse {
        val query = buildString {
            append("?sampleRate=16000&source=").append(java.net.URLEncoder.encode(source, "UTF-8"))
            if (targets.isNotEmpty()) append("&targets=").append(java.net.URLEncoder.encode(targets.joinToString(","), "UTF-8"))
        }
        val res = request("/v1/transcribe$query", pcm, "application/octet-stream")
        val out = LinkedHashMap<String, String>()
        res.optJSONObject("out")?.let { o -> for (key in o.keys()) out[key] = o.getString(key) }
        val missing = mutableListOf<String>()
        res.optJSONObject("errors")?.keys()?.forEach { missing.add(it) }
        Phrase(
            lang = if (res.isNull("lang")) null else res.optString("lang").ifEmpty { null },
            text = res.optString("text"),
            out = out,
            command = res.optString("command").ifEmpty { null },
            missing = missing,
        )
    }

    /** A reply missing an expected field becomes an [AfaraException], never a crash. */
    private inline fun <T> parse(block: () -> T): T = try {
        block()
    } catch (e: org.json.JSONException) {
        throw AfaraException("bad_response", "The server sent an unexpected reply.")
    }

    private suspend fun post(path: String, body: JSONObject): JSONObject =
        request(path, body.toString().toByteArray(Charsets.UTF_8), "application/json")

    private suspend fun request(path: String, body: ByteArray, contentType: String): JSONObject = withContext(Dispatchers.IO) {
        if (!baseUrl.startsWith("https://") && !baseUrl.startsWith("http://")) {
            throw AfaraException("no_server", "Set your Afara server address in Afara settings.")
        }
        val conn = (URL(baseUrl + path).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 130_000 // covers a model-server cold start
            doOutput = true
            setRequestProperty("Content-Type", contentType)
            setRequestProperty("Accept", "application/json")
            if (!apiKey.isNullOrBlank()) setRequestProperty("Authorization", "Bearer $apiKey")
        }
        try {
            conn.setFixedLengthStreamingMode(body.size)
            conn.outputStream.use { it.write(body) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            val json = try {
                JSONObject(text)
            } catch (e: Exception) {
                throw AfaraException("bad_response", "The server sent an unexpected reply ($status).")
            }
            if (status !in 200..299) {
                val err = json.optJSONObject("error")
                val code = err?.optString("code").orEmpty().ifEmpty { "http_$status" }
                val message = err?.optString("message").orEmpty().ifEmpty { "Request failed ($status)." }
                throw AfaraException(code, message)
            }
            json
        } catch (e: IOException) {
            throw AfaraException("network", "Could not reach the Afara server. Check your connection.")
        } finally {
            conn.disconnect()
        }
    }
}
