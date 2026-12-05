package app.afara.sdk

import java.text.Normalizer

/**
 * "Hey Afara" voice commands. Kotlin twin of web/commands.js: keep the two in step.
 *
 *   "Hey Afara, I'm dictating in English, send it in Japanese. See you at 6."
 *     -> Source(en), Target(ja), Text("See you at 6.")
 *   "...see you then. Hey Afara, send." -> Text, Send
 *
 * Setting a language never sends; only "send" with no language after it does.
 */
object AfaraCommands {

    sealed class Step {
        data class Text(val text: String) : Step()
        data class Source(val lang: String) : Step()
        data class Target(val lang: String) : Step()
        object Wake : Step() { override fun toString() = "Wake" }
        object Send : Step() { override fun toString() = "Send" }
        object NewLine : Step() { override fun toString() = "NewLine" }
        object Delete : Step() { override fun toString() = "Delete" }
        object Stop : Step() { override fun toString() = "Stop" }
        object Cancel : Step() { override fun toString() = "Cancel" }
    }

    private val NAMES: Map<String, List<String>> = mapOf(
        "en" to listOf("english", "anglais", "ingles", "englisch", "inglese", "geesi", "eigo", "英語"),
        "fr" to listOf("french", "francais", "frances", "franzosisch", "francese", "faranse", "furansugo", "フランス語"),
        "ja" to listOf("japanese", "japonais", "japones", "japanisch", "giapponese", "nihongo", "日本語"),
        "es" to listOf("spanish", "espanol", "espagnol", "spanisch", "spagnolo", "castellano", "supeingo", "スペイン語"),
        "yo" to listOf("yoruba", "yorouba", "ヨルバ語"),
        "af" to listOf("afrikaans"),
        "am" to listOf("amharic", "amharique"),
        "ar" to listOf("arabic", "arabe", "arabisch"),
        "bn" to listOf("bengali", "bangla"),
        "cs" to listOf("czech", "tcheque"),
        "da" to listOf("danish", "danois"),
        "de" to listOf("german", "allemand", "aleman", "deutsch", "tedesco", "doitsugo", "ドイツ語"),
        "el" to listOf("greek", "grec", "griego"),
        "fa" to listOf("persian", "farsi", "persan"),
        "fi" to listOf("finnish", "finnois"),
        "ha" to listOf("hausa", "haoussa"),
        "he" to listOf("hebrew", "hebreu"),
        "hi" to listOf("hindi"),
        "hu" to listOf("hungarian", "hongrois"),
        "id" to listOf("indonesian", "bahasa indonesia", "indonesien"),
        "ig" to listOf("igbo", "ibo"),
        "it" to listOf("italian", "italien", "italiano", "italienisch", "itariago", "イタリア語"),
        "ko" to listOf("korean", "coreen", "coreano", "kankokugo", "韓国語"),
        "ms" to listOf("malay", "bahasa melayu", "malais"),
        "nl" to listOf("dutch", "neerlandais", "nederlands", "hollandais"),
        "no" to listOf("norwegian", "norvegien", "norsk"),
        "pl" to listOf("polish", "polonais", "polski"),
        "pt" to listOf("portuguese", "portugais", "portugues", "portugiesisch", "porutogarugo", "ポルトガル語"),
        "ro" to listOf("romanian", "roumain"),
        "ru" to listOf("russian", "russe", "ruso", "russisch", "roshiago", "ロシア語"),
        "so" to listOf("somali"),
        "sv" to listOf("swedish", "suedois", "svenska"),
        "sw" to listOf("swahili", "kiswahili"),
        "ta" to listOf("tamil", "tamoul"),
        "te" to listOf("telugu", "telougou"),
        "th" to listOf("thai", "thailandais"),
        "tl" to listOf("tagalog", "filipino"),
        "tr" to listOf("turkish", "turc", "turco", "turkce"),
        "uk" to listOf("ukrainian", "ukrainien"),
        "ur" to listOf("urdu", "ourdou"),
        "vi" to listOf("vietnamese", "vietnamien", "tieng viet"),
        "xh" to listOf("xhosa", "isixhosa"),
        "zh" to listOf("chinese", "mandarin", "chinois", "chino", "chinesisch", "chugokugo", "中国語", "中文"),
        "zu" to listOf("zulu", "isizulu", "zoulou"),
    )

    private val GREETINGS = setOf("hey", "hi", "ok", "okay", "hello", "oi", "ey", "he")
    private val WAKE_ONE = setOf("afara", "aphara", "afarah", "afra", "afaraa", "afaro")
    private val WAKE_TWO = listOf("a" to "fara", "afar" to "a", "a" to "farah", "of" to "ara", "a" to "para")
    private val SUBJECT = setOf("i", "im", "ill", "am", "will", "going", "gonna", "gon", "na", "to", "let", "me", "be", "want", "wanna", "shall", "can")
    private val SOURCE_VERBS = setOf("dictate", "dictating", "speak", "speaking", "talk", "talking", "type", "typing", "say", "saying")
    private val WRITE_VERBS = setOf("write", "writing")
    private val TARGET_VERBS = setOf("send", "translate", "put", "give", "make", "turn", "output", "reply", "respond", "answer", "convert", "write", "type", "say", "deliver", "post")
    private val OBJECTS = setOf("it", "this", "that", "them", "me", "my", "message", "messages", "everything", "the", "text", "words", "all", "out", "back")
    private val PREPS = setOf("in", "into", "to", "as")
    private val SWITCH_VERBS = setOf("switch", "change", "set", "go", "move")
    private val SWITCH_OBJECTS = setOf("it", "the", "language", "output", "target", "over", "back")
    private val FILLERS = setOf("please", "and", "then", "also", "so", "now", "um", "uh", "okay", "ok", "right", "just", "kindly")

    private data class Token(val w: String, val start: Int, val end: Int)
    private data class Alias(val code: String, val words: List<String>)
    private data class LangMatch(val code: String, val used: Int)

    private val WORD = Regex("[\\p{L}\\p{M}\\p{N}'’]+")
    private val MARKS = Regex("\\p{Mn}+")

    private fun normalizeWord(w: String): String =
        MARKS.replace(Normalizer.normalize(w, Normalizer.Form.NFD), "").replace("'", "").replace("’", "").lowercase()

    private val ALL_NAMES: Map<String, List<String>> =
        NAMES.mapValues { (code, names) -> names + AfaraCommandPhrases.EXTRA_NAMES[code].orEmpty() }

    // Japanese is written without spaces, so runs of kana and kanji are split on the command words
    // and language names Afara knows (longest first); anything else stays together.
    private val CJK = Regex("[\\p{IsHiragana}\\p{IsKatakana}\\p{IsHan}]")
    private val JA_WORDS: List<String> = (
        AfaraCommandPhrases.PHRASES["ja"].orEmpty().map { it.first } +
            ALL_NAMES.values.flatten().filter { CJK.containsMatchIn(it) }
        ).sortedByDescending { it.length }

    private fun splitJapanese(word: String, offset: Int, out: MutableList<Token>) {
        var p = 0
        var pending = -1
        fun flush(to: Int) {
            if (pending >= 0) out += Token(normalizeWord(word.substring(pending, to)), offset + pending, offset + to)
            pending = -1
        }
        while (p < word.length) {
            val hit = JA_WORDS.firstOrNull { word.startsWith(it, p) }
            if (hit != null) {
                flush(p)
                out += Token(normalizeWord(hit), offset + p, offset + p + hit.length)
                p += hit.length
            } else {
                if (pending < 0) pending = p
                p++
            }
        }
        flush(word.length)
    }

    private fun tokenize(text: String): List<Token> {
        val out = mutableListOf<Token>()
        for (m in WORD.findAll(text)) {
            if (CJK.containsMatchIn(m.value)) splitJapanese(m.value, m.range.first, out)
            else out += Token(normalizeWord(m.value), m.range.first, m.range.last + 1)
        }
        return out
    }

    // Command phrases in other languages, rewritten to English words (longest first).
    private data class Rewrite(val from: List<String>, val to: List<String>)
    private val REWRITES: List<Rewrite> = AfaraCommandPhrases.PHRASES.values.flatten()
        .map { (from, to) -> Rewrite(from.split(' ').map { normalizeWord(it) }, to.split(' ')) }
        .sortedByDescending { it.from.size }

    private fun toEnglish(t: List<Token>): List<Token> {
        val out = mutableListOf<Token>()
        var i = 0
        while (i < t.size) {
            val r = REWRITES.firstOrNull { x -> x.from.indices.all { k -> t.getOrNull(i + k)?.w == x.from[k] } }
            if (r == null) {
                out += t[i++]
                continue
            }
            val start = t[i].start
            val end = t[i + r.from.size - 1].end
            for (w in r.to) out += Token(w, start, end)
            i += r.from.size
        }
        return out
    }

    private val ALIASES: List<Alias> = ALL_NAMES.flatMap { (code, names) ->
        names.map { name -> Alias(code, name.split(' ').map { normalizeWord(it) }) }
    }.sortedByDescending { it.words.size }

    private fun matchLanguage(t: List<Token>, i: Int): LangMatch? {
        for (a in ALIASES) {
            if (a.words.indices.all { k -> t.getOrNull(i + k)?.w == a.words[k] }) return LangMatch(a.code, a.words.size)
        }
        return null
    }

    /** Language code for a name like "Japanese", "japonais" or "日本語", or null. */
    fun languageFromName(name: String): String? {
        val t = tokenize(name)
        val m = if (t.isEmpty()) null else matchLanguage(t, 0)
        return if (m != null && m.used == t.size) m.code else null
    }

    private fun w(t: List<Token>, i: Int): String? = t.getOrNull(i)?.w

    private fun matchWake(t: List<Token>, i: Int): Int {
        var j = i
        if (w(t, j) in GREETINGS) j++
        if (w(t, j) in WAKE_ONE) return j + 1
        for ((a, b) in WAKE_TWO) if (w(t, j) == a && w(t, j + 1) == b) return j + 2
        return -1
    }

    private fun isWakeAt(t: List<Token>, i: Int, atStart: Boolean): Int {
        val end = matchWake(t, i)
        if (end < 0) return -1
        // Without a greeting, "Afara" only counts at the very start of what was heard.
        if (w(t, i) !in GREETINGS && !atStart) return -1
        return end
    }

    private fun readCommands(t: List<Token>, start: Int): Pair<List<Step>, Int> {
        val actions = mutableListOf<Step>()
        var i = start
        var progress = true
        while (progress && i < t.size) {
            progress = false
            while (w(t, i) in FILLERS) i++
            val begin = i
            val cur = w(t, i)
            val next = w(t, i + 1)

            if (cur == "send") {
                var j = i + 1
                while (w(t, j) in OBJECTS || w(t, j) == "now" || w(t, j) == "please") j++
                val hasLang = (w(t, j) in PREPS && matchLanguage(t, j + 1) != null) || matchLanguage(t, j) != null
                if (!hasLang) {
                    actions += Step.Send
                    i = j
                    progress = true
                    continue
                }
            }
            if (cur == "new" && (next == "line" || next == "paragraph")) {
                actions += Step.NewLine
                i += 2
                progress = true
                continue
            }
            if ((cur == "delete" || cur == "scratch" || cur == "remove" || cur == "undo") &&
                (next == "that" || next == "it" || next == "this" || cur == "undo")
            ) {
                actions += Step.Delete
                i += if (cur == "undo" && next !in setOf("that", "it", "this")) 1 else 2
                progress = true
                continue
            }
            if (cur == "stop" || cur == "done" || cur == "finish" || cur == "finished" || (cur == "thats" && next == "all")) {
                actions += Step.Stop
                i += if (cur == "thats") 2 else 1
                if (w(t, i) == "listening") i++
                progress = true
                continue
            }
            if (cur == "cancel" || cur == "discard" || (cur == "start" && next == "over") ||
                (cur == "clear" && (next == "it" || next == "that" || next == "all"))
            ) {
                actions += Step.Cancel
                i += if (cur == "cancel" || cur == "discard") 1 else 2
                progress = true
                continue
            }

            // "English to Japanese"
            val pairFrom = matchLanguage(t, i)
            if (pairFrom != null && w(t, i + pairFrom.used) in PREPS) {
                val pairTo = matchLanguage(t, i + pairFrom.used + 1)
                if (pairTo != null) {
                    actions += Step.Source(pairFrom.code)
                    actions += Step.Target(pairTo.code)
                    i += pairFrom.used + 1 + pairTo.used
                    progress = true
                    continue
                }
            }

            // "日本語で送って" (Japanese in send), "フランス語にして": language, then preposition, then verb
            if (pairFrom != null && w(t, i + pairFrom.used) in PREPS) {
                val verb = w(t, i + pairFrom.used + 1)
                if (verb in TARGET_VERBS || verb in SOURCE_VERBS) {
                    val isSource = verb in SOURCE_VERBS && verb != "type" && verb != "say"
                    actions += if (isSource) Step.Source(pairFrom.code) else Step.Target(pairFrom.code)
                    i += pairFrom.used + 2
                    progress = true
                    continue
                }
            }

            // "from English"
            if (cur == "from") {
                val l = matchLanguage(t, i + 1)
                if (l != null) {
                    actions += Step.Source(l.code)
                    i += 1 + l.used
                    progress = true
                    continue
                }
            }

            // "switch to French"
            if (cur in SWITCH_VERBS) {
                var j = i + 1
                while (w(t, j) in SWITCH_OBJECTS) j++
                if (w(t, j) in PREPS) j++
                val l = matchLanguage(t, j)
                if (l != null) {
                    actions += Step.Target(l.code)
                    i = j + l.used
                    progress = true
                    continue
                }
            }

            // "I'm dictating in English", "speak Yoruba"
            run {
                var j = i
                var subject = false
                while (w(t, j) in SUBJECT) {
                    j++
                    subject = true
                }
                val verb = w(t, j)
                val isSource = verb in SOURCE_VERBS || (verb in WRITE_VERBS && subject)
                if (isSource && w(t, j + 1) !in OBJECTS) {
                    var k = j + 1
                    if (w(t, k) == "in") k++
                    val l = matchLanguage(t, k)
                    if (l != null) {
                        actions += Step.Source(l.code)
                        i = k + l.used
                        progress = true
                    }
                }
            }
            if (progress) continue

            // "send it in Japanese", "translate to French", "in Spanish"
            run {
                var j = i
                if (w(t, j) in TARGET_VERBS) {
                    j++
                    while (w(t, j) in OBJECTS) j++
                }
                if (w(t, j) in PREPS) j++
                val l = if (j > i) matchLanguage(t, j) else null
                if (l != null) {
                    actions += Step.Target(l.code)
                    i = j + l.used
                    progress = true
                }
            }
            if (progress) continue

            // A language name on its own: "Hey Afara, Japanese."
            val bare = matchLanguage(t, i)
            if (bare != null && actions.isEmpty()) {
                actions += Step.Target(bare.code)
                i += bare.used
                progress = true
                continue
            }
            i = begin
        }
        return actions to i
    }

    private val LEADING = Regex("^[\\s,.;:!?、。，]+")

    /** Splits what was heard into commands and message text, in order. */
    fun parse(text: String): List<Step> {
        val steps = mutableListOf<Step>()
        if (text.isBlank()) return steps
        val t = toEnglish(tokenize(text))
        var contentStart = 0
        fun pushText(from: Int, to: Int) {
            val piece = LEADING.replace(text.substring(from, to), "").trim()
            if (piece.isNotEmpty()) steps += Step.Text(piece)
        }
        var i = 0
        while (i < t.size) {
            val wakeEnd = isWakeAt(t, i, i == 0)
            if (wakeEnd < 0) {
                i++
                continue
            }
            pushText(contentStart, t[i].start)
            steps += Step.Wake
            val (actions, next) = readCommands(t, wakeEnd)
            steps += actions
            contentStart = if (next < t.size) t[next].start else text.length
            i = next
        }
        pushText(contentStart, text.length)
        return steps
    }

    /** True when the words start with "Hey Afara". */
    fun startsWithWake(text: String): Boolean {
        val t = toEnglish(tokenize(text))
        return t.isNotEmpty() && isWakeAt(t, 0, true) > 0
    }
}
