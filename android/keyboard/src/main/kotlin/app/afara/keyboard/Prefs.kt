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

    /** The language you speak or type, or "auto". */
    var source: String
        get() = (sp.getString("source", "auto") ?: "auto").let { if (it == "auto" || AfaraLanguages.isSupported(it)) it else "auto" }
        set(v) = sp.edit().putString("source", v).apply()

    /** The language to send it in. */
    var target: String
        get() = (sp.getString("target", "ja") ?: "ja").let { if (AfaraLanguages.isSupported(it)) it else "en" }
        set(v) = sp.edit().putString("target", v).apply()

    /** Listen for "Hey Afara" whenever the keyboard is on screen. */
    var handsFree: Boolean
        get() = sp.getBoolean("hands_free", false)
        set(v) = sp.edit().putBoolean("hands_free", v).apply()

    /** For apps without a Send key (for example WhatsApp with "Enter is send" on): send by pressing Enter. */
    var enterToSend: Boolean
        get() = sp.getBoolean("enter_to_send", false)
        set(v) = sp.edit().putBoolean("enter_to_send", v).apply()
}
