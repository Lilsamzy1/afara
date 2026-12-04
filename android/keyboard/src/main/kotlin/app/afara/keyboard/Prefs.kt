package app.afara.keyboard

import android.content.Context
import app.afara.sdk.AfaraLanguages

/** Saved keyboard settings. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("afara", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = sp.getString("server_url", "") ?: ""
        set(v) = sp.edit().putString("server_url", v.trim()).apply()

    var apiKey: String
        get() = sp.getString("api_key", "") ?: ""
        set(v) = sp.edit().putString("api_key", v.trim()).apply()

    /** Input language code, or "auto". */
    var source: String
        get() = sp.getString("source", "auto") ?: "auto"
        set(v) = sp.edit().putString("source", v).apply()

    var targets: List<String>
        get() = (sp.getString("targets", "en,fr,es,ja,yo") ?: "")
            .split(',')
            .filter { AfaraLanguages.isSupported(it) }
            .take(AfaraLanguages.MAX_TARGETS)
        set(v) = sp.edit().putString("targets", v.take(AfaraLanguages.MAX_TARGETS).joinToString(",")).apply()

    var style: String
        get() = sp.getString("style", "natural") ?: "natural"
        set(v) = sp.edit().putString("style", v).apply()
}
