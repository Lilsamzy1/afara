package app.afara.sdk

/** Languages Afara accepts. Keep in step with server/src/languages.js. */
object AfaraLanguages {
    data class Language(val code: String, val name: String, val native: String, val launch: Boolean = false)

    val ALL: List<Language> = listOf(
        Language("en", "English", "English", true),
        Language("fr", "French", "Français", true),
        Language("ja", "Japanese", "日本語", true),
        Language("es", "Spanish", "Español", true),
        Language("yo", "Yoruba", "Yorùbá", true),
        Language("af", "Afrikaans", "Afrikaans"),
        Language("am", "Amharic", "አማርኛ"),
        Language("ar", "Arabic", "العربية"),
        Language("bn", "Bengali", "বাংলা"),
        Language("cs", "Czech", "Čeština"),
        Language("da", "Danish", "Dansk"),
        Language("de", "German", "Deutsch"),
        Language("el", "Greek", "Ελληνικά"),
        Language("fa", "Persian", "فارسی"),
        Language("fi", "Finnish", "Suomi"),
        Language("ha", "Hausa", "Hausa"),
        Language("he", "Hebrew", "עברית"),
        Language("hi", "Hindi", "हिन्दी"),
        Language("hu", "Hungarian", "Magyar"),
        Language("id", "Indonesian", "Bahasa Indonesia"),
        Language("ig", "Igbo", "Igbo"),
        Language("it", "Italian", "Italiano"),
        Language("ko", "Korean", "한국어"),
        Language("ms", "Malay", "Bahasa Melayu"),
        Language("nl", "Dutch", "Nederlands"),
        Language("no", "Norwegian", "Norsk"),
        Language("pl", "Polish", "Polski"),
        Language("pt", "Portuguese", "Português"),
        Language("ro", "Romanian", "Română"),
        Language("ru", "Russian", "Русский"),
        Language("so", "Somali", "Soomaali"),
        Language("sv", "Swedish", "Svenska"),
        Language("sw", "Swahili", "Kiswahili"),
        Language("ta", "Tamil", "தமிழ்"),
        Language("te", "Telugu", "తెలుగు"),
        Language("th", "Thai", "ไทย"),
        Language("tl", "Tagalog", "Tagalog"),
        Language("tr", "Turkish", "Türkçe"),
        Language("uk", "Ukrainian", "Українська"),
        Language("ur", "Urdu", "اردو"),
        Language("vi", "Vietnamese", "Tiếng Việt"),
        Language("xh", "Xhosa", "isiXhosa"),
        Language("zh", "Chinese", "中文"),
        Language("zu", "Zulu", "isiZulu"),
    )

    private val byCode = ALL.associateBy { it.code }

    /** Locales for the phone's own speech recognizer. Others use the Afara server. */
    val SPEECH_LOCALES: Map<String, String> = mapOf(
        "en" to "en-US", "fr" to "fr-FR", "es" to "es-ES", "ja" to "ja-JP", "pt" to "pt-BR",
        "de" to "de-DE", "it" to "it-IT", "nl" to "nl-NL", "ru" to "ru-RU", "uk" to "uk-UA",
        "pl" to "pl-PL", "tr" to "tr-TR", "ar" to "ar-SA", "hi" to "hi-IN", "zh" to "zh-CN",
        "ko" to "ko-KR", "vi" to "vi-VN", "id" to "id-ID", "sw" to "sw-KE", "af" to "af-ZA", "zu" to "zu-ZA",
    )

    /** Languages written without spaces between words. */
    val NO_SPACE: Set<String> = setOf("ja", "zh", "th")

    const val MAX_TARGETS = 5

    fun isSupported(code: String?): Boolean = code != null && byCode.containsKey(code)

    fun name(code: String): String = byCode[code]?.name ?: code

    /** "en-US" -> "en" */
    fun base(code: String): String = code.lowercase().split('-', '_').first()
}
