package app.afara.keyboard

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
import android.os.Build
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
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.afara.sdk.Afara
import app.afara.sdk.AfaraCommands
import app.afara.sdk.AfaraCommands.Step
import app.afara.sdk.AfaraDictation
import app.afara.sdk.AfaraException
import app.afara.sdk.AfaraLanguages
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The Afara keyboard: speak or type in your language, send it in theirs.
 *
 * Your words collect in the keyboard's own buffer and the strip above the keys
 * shows them in the target language. Insert (or "Hey Afara, stop") fills the
 * app's text box; Send (or "Hey Afara, send") fills it and presses the app's Send key.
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

    // Route and field
    private var source = "auto"
    private var target = "ja"
    private var detected: String? = null
    private var privateField = false
    private var translateOn = true

    // Message
    private val buffer = StringBuilder()
    private val segments = ArrayDeque<String>() // dictated pieces, for "delete that"
    private var translation: String? = null
    private var translationFor: String? = null
    private var translateJob: Job? = null
    private var shift = false
    private var symbols = false
    private var picking: String? = null // "source" or "target" while the language list is open

    // Listening
    private var recognizer: SpeechRecognizer? = null
    private var dictation: AfaraDictation? = null
    private var listening = false
    private var awake = false // hands-free: "Hey Afara" heard
    private var idleJob: Job? = null
    private var fillWhenDone = false // after stop: fill the box once the last words arrive

    // Views
    private lateinit var root: LinearLayout
    private lateinit var routeRow: LinearLayout
    private lateinit var info: TextView
    private lateinit var output: TextView
    private lateinit var actions: LinearLayout
    private lateinit var body: LinearLayout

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
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }
        routeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        info = TextView(this).apply {
            setTextColor(MUTED)
            textSize = 12f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.START
            setPadding(dp(6), dp(2), dp(6), 0)
        }
        output = TextView(this).apply {
            setTextColor(TEXT)
            textSize = 18f
            maxLines = 3
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(6), dp(4), dp(6), dp(4))
            minHeight = dp(44)
        }
        actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(routeRow)
        root.addView(info)
        root.addView(output)
        root.addView(actions)
        root.addView(body)
        renderAll()
        return root
    }

    override fun onStartInputView(editorInfo: EditorInfo, restarting: Boolean) {
        super.onStartInputView(editorInfo, restarting)
        source = prefs.source
        target = prefs.target
        privateField = isPrivate(editorInfo)
        if (!restarting) clearMessage()
        shift = false
        symbols = false
        picking = null
        if (::root.isInitialized) renderAll()
        if (prefs.handsFree && !privateField && !listening && hasMic()) startListening(wakeFirst = true)
    }

    override fun onFinishInputView(finishingInput: Boolean) {
        cancelListening()
        clearMessage()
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
        renderBody()
    }

    private fun renderStrip() {
        if (!::root.isInitialized) return
        routeRow.removeAllViews()
        actions.removeAllViews()
        if (!translating) {
            info.text = if (privateField) "Private field: typing goes straight in, nothing is translated or heard." else "Translation is off."
            output.text = ""
            if (!privateField) actions.addView(actionButton("Translation on", primary = true) { translateOn = true; renderAll() })
            return
        }
        val from = if (source == "auto") (detected?.let { AfaraLanguages.name(it) } ?: "Detect") else AfaraLanguages.name(source)
        routeRow.addView(routeButton(from) { picking = if (picking == "source") null else "source"; renderAll() })
        routeRow.addView(TextView(this).apply {
            text = "⌒"
            textSize = 22f
            setTextColor(BRASS)
            setPadding(dp(8), 0, dp(8), 0)
            contentDescription = "Swap languages"
            setOnClickListener { swap() }
        })
        routeRow.addView(routeButton(AfaraLanguages.name(target)) { picking = if (picking == "target") null else "target"; renderAll() })
        routeRow.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        routeRow.addView(TextView(this).apply {
            text = if (prefs.handsFree) "Hey Afara: on" else "Hey Afara: off"
            textSize = 12f
            setTextColor(if (prefs.handsFree) BRASS else MUTED)
            setPadding(dp(10), dp(6), dp(10), dp(6))
            background = pill(if (prefs.handsFree) KEY_ON else KEY)
            contentDescription = "Listen for Hey Afara"
            setOnClickListener { toggleHandsFree() }
        })

        info.text = when {
            listening && prefs.handsFree && !awake -> "Waiting for “Hey Afara”…"
            listening -> if (buffer.isEmpty()) "Listening… speak, then pause." else "${AfaraLanguages.name(detected ?: source)}: $buffer"
            buffer.isEmpty() -> "Type or tap the mic. Say “Hey Afara, send it in French” to switch."
            else -> "${if (source == "auto") (detected?.let { AfaraLanguages.name(it) } ?: "You") else AfaraLanguages.name(source)}: $buffer"
        }
        output.text = translation ?: ""
        output.setTextColor(if (translationFor == buffer.toString()) TEXT else MUTED)

        actions.addView(actionButton("Insert") { scope.launch { fillBox() } })
        actions.addView(actionButton("Send", primary = true) { scope.launch { sendMessage() } })
        actions.addView(actionButton("Check") { check() })
        actions.addView(actionButton("Off") { translateOn = false; cancelListening(); clearMessage(); renderAll() })
    }

    private fun renderBody() {
        if (!::root.isInitialized) return
        body.removeAllViews()
        val pick = picking
        if (pick != null && translating) {
            body.addView(languageList(pick), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(46 * 4 + 12)))
            return
        }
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
            body.addView(line, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(46)))
        }
    }

    /** A scrollable list of languages, launch languages first, replacing the keys while open. */
    private fun languageList(which: String): View {
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val options = mutableListOf<Pair<String, String>>()
        if (which == "source") options += "auto" to "Detect it for me"
        AfaraLanguages.ALL.sortedWith(compareByDescending<AfaraLanguages.Language> { it.launch }.thenBy { it.name })
            .forEach { options += it.code to "${it.name}  ${if (it.native != it.name) it.native else ""}".trim() }
        var line: LinearLayout? = null
        options.forEachIndexed { index, (code, labelText) ->
            if (index % 2 == 0) {
                line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                list.addView(line, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(46)))
            }
            val selected = code == (if (which == "source") source else target)
            line?.addView(TextView(this).apply {
                text = labelText
                textSize = 15f
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(14), 0, dp(8), 0)
                setTextColor(if (selected) Color.WHITE else TEXT)
                background = pill(if (selected) ACCENT else KEY, radius = 8)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply { setMargins(dp(2), dp(3), dp(2), dp(3)) }
                setOnClickListener {
                    picking = null
                    if (which == "source") setSource(code) else setTarget(code)
                    renderAll()
                }
            })
        }
        return ScrollView(this).apply { addView(list) }
    }

    private fun routeButton(text: String, onClick: () -> Unit): View = TextView(this).apply {
        this.text = "$text ▾"
        textSize = 16f
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(TEXT)
        setPadding(dp(8), dp(6), dp(8), dp(6))
        setOnClickListener { onClick() }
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
            setTextColor(if (label == KEY_MIC) BG else TEXT)
            background = pill(
                when {
                    label == KEY_MIC && listening -> DANGER
                    label == KEY_MIC -> BRASS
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
                KEY_MIC -> if (listening) "Stop listening" else "Speak"
                KEY_SPACE -> "Space"
                else -> shown
            }
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
                setMargins(dp(2), dp(3), dp(2), dp(3))
            }
            setOnClickListener { onKey(label) }
            if (label == KEY_BACK) {
                setOnLongClickListener {
                    if (translating && buffer.isNotEmpty()) clearMessage() else repeat(10) { sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL) }
                    renderStrip()
                    true
                }
            }
        }
    }

    private fun actionButton(label: String, primary: Boolean = false, onClick: () -> Unit): View = TextView(this).apply {
        text = label
        textSize = 13f
        setTypeface(typeface, if (primary) Typeface.BOLD else Typeface.NORMAL)
        setTextColor(if (primary) BG else TEXT)
        gravity = Gravity.CENTER
        background = pill(if (primary) BRASS else KEY)
        setPadding(dp(10), dp(7), dp(10), dp(7))
        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), dp(2), dp(2), dp(4)) }
        setOnClickListener { onClick() }
    }

    // ---------------------------------------------------------------- route

    private fun setSource(code: String) {
        if (code == source) return
        source = code
        prefs.source = code
        detected = null
        retranslate()
        if (listening) restartListening()
    }

    private fun setTarget(code: String) {
        if (code == target) return
        target = code
        prefs.target = code
        translation = null
        translationFor = null
        retranslate()
    }

    private fun swap() {
        val from = if (source == "auto") detected else source
        if (from == null) {
            info.text = "Pick the language you speak first, then swap."
            return
        }
        val newSource = target
        target = from
        prefs.target = from
        val carried = translation
        clearMessage()
        if (!carried.isNullOrEmpty()) buffer.append(carried)
        setSource(newSource)
        renderAll()
    }

    private fun toggleHandsFree() {
        prefs.handsFree = !prefs.handsFree
        if (prefs.handsFree) {
            if (!hasMic()) {
                askForMic()
                prefs.handsFree = false
            } else if (!listening) {
                startListening(wakeFirst = true)
            } else {
                awake = false
            }
        } else if (listening && !awake) {
            stopListening(fill = false)
        }
        renderAll()
    }

    // ---------------------------------------------------------------- keys

    private fun onKey(label: String) {
        when (label) {
            KEY_SHIFT -> { shift = !shift; renderBody() }
            KEY_123 -> { symbols = true; renderBody() }
            KEY_ABC -> { symbols = false; renderBody() }
            KEY_GLOBE -> switchToNextInputMethod(false)
            KEY_MIC -> if (listening) stopListening(fill = true) else startListening(wakeFirst = false)
            KEY_BACK -> backspace()
            KEY_ENTER -> enter()
            KEY_SPACE -> type(" ")
            else -> {
                type(if (shift && !symbols) label.uppercase() else label)
                if (shift) { shift = false; renderBody() }
            }
        }
    }

    private fun type(s: String) {
        if (!translating) {
            currentInputConnection?.commitText(s, 1)
            return
        }
        buffer.append(s)
        segments.clear()
        retranslate(typing = true)
    }

    private fun backspace() {
        if (translating && buffer.isNotEmpty()) {
            val end = buffer.length
            val start = if (end >= 2 && Character.isSurrogatePair(buffer[end - 2], buffer[end - 1])) end - 2 else end - 1
            buffer.delete(start, end)
            segments.clear()
            retranslate(typing = true)
        } else {
            sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL)
        }
    }

    private fun enter() {
        if (translating && buffer.isNotEmpty()) {
            scope.launch { fillBox() }
            return
        }
        if (!sendDefaultEditorAction(true)) sendKeyChar('\n')
    }

    // ---------------------------------------------------------------- translation

    /** Translates the whole buffer into the target language. */
    private fun retranslate(typing: Boolean = false) {
        translateJob?.cancel()
        renderStrip()
        val text = buffer.toString().trim()
        if (text.isEmpty()) {
            translation = null
            translationFor = null
            renderStrip()
            return
        }
        val wait = if (typing && text.last() !in ".!?。！？") 600L else 0L
        translateJob = scope.launch {
            delay(wait)
            translateNow()
        }
    }

    private suspend fun translateNow(): String? {
        val text = buffer.toString().trim()
        if (text.isEmpty()) return null
        if (translationFor == buffer.toString() && translation != null) return translation
        return try {
            val r = engine().translate(text, listOf(target), source)
            if (buffer.toString().trim() != text) return null // the message changed meanwhile
            if (source == "auto") detected = r.source
            translation = r.out[target]
            translationFor = buffer.toString()
            if (translation == null) info.text = "There is no model for ${AfaraLanguages.name(target)} yet."
            renderStrip()
            translation
        } catch (e: AfaraException) {
            info.text = e.message
            null
        } catch (e: IllegalArgumentException) {
            info.text = e.message
            null
        }
    }

    /** Puts the translation into the app's text box. Returns false if there was nothing to put in. */
    private suspend fun fillBox(): Boolean {
        if (buffer.isEmpty()) return false
        val text = translateNow() ?: return false
        currentInputConnection?.commitText(text, 1)
        clearMessage()
        renderStrip()
        return true
    }

    /** Fills the box, then presses the app's Send key if it has one. */
    private suspend fun sendMessage() {
        fillBox() // nothing pending is fine: the text may already be in the box
        val action = (currentInputEditorInfo?.imeOptions ?: 0) and EditorInfo.IME_MASK_ACTION
        when {
            action == EditorInfo.IME_ACTION_SEND -> {
                currentInputConnection?.performEditorAction(EditorInfo.IME_ACTION_SEND)
                info.text = "Sent."
            }
            prefs.enterToSend -> {
                sendDownUpKeyEvents(KeyEvent.KEYCODE_ENTER)
                info.text = "Sent with Enter."
            }
            currentInputEditorInfo?.packageName in WHATSAPP -> {
                info.text = "WhatsApp: turn on Settings › Chats › Enter is send, then tap “Use Enter to send” here."
                actions.removeAllViews()
                actions.addView(actionButton("Use Enter to send", primary = true) {
                    prefs.enterToSend = true
                    info.text = "Done. Next time “Hey Afara, send” will send in WhatsApp."
                    renderStrip()
                })
            }
            else -> info.text = "This app has no Send key for keyboards. Tap its Send button."
        }
    }

    private fun check() {
        val text = translation ?: return
        val back = if (source == "auto") detected else source
        if (back == null || back == target) return
        scope.launch {
            try {
                val r = engine().backtranslate(text, target, back)
                info.text = "Back in ${AfaraLanguages.name(back)}: $r"
            } catch (e: AfaraException) {
                info.text = e.message
            }
        }
    }

    private fun clearMessage() {
        translateJob?.cancel()
        buffer.setLength(0)
        segments.clear()
        translation = null
        translationFor = null
    }

    private fun joiner(code: String?): String = if (code != null && code in AfaraLanguages.NO_SPACE) "" else " "

    // ---------------------------------------------------------------- what was heard

    private fun handleHeard(said: String, lang: String?) {
        if (lang != null && source == "auto" && AfaraLanguages.isSupported(lang)) detected = lang
        val steps = AfaraCommands.parse(said)
        val woke = steps.any { it == Step.Wake }
        if (prefs.handsFree && !awake && !woke) return // hands-free: ignore talk until "Hey Afara"
        var restart = false
        for (step in steps) {
            when (step) {
                Step.Wake -> if (prefs.handsFree && !awake) awake = true
                is Step.Text -> {
                    val sep = if (buffer.isNotEmpty() && !buffer.last().isWhitespace()) joiner(detected ?: source) else ""
                    buffer.append(sep).append(step.text)
                    segments.addLast(sep + step.text)
                    retranslate()
                }
                is Step.Source -> {
                    if (step.lang != source) {
                        source = step.lang
                        prefs.source = step.lang
                        restart = true
                        retranslate()
                    }
                }
                is Step.Target -> setTarget(step.lang)
                Step.NewLine -> {
                    buffer.append('\n')
                    segments.addLast("\n")
                    retranslate()
                }
                Step.Delete -> {
                    val last = segments.removeLastOrNull()
                    if (last != null && buffer.endsWith(last)) buffer.setLength(buffer.length - last.length)
                    retranslate()
                }
                Step.Cancel -> {
                    clearMessage()
                    info.text = "Cleared."
                }
                Step.Send -> {
                    scope.launch { sendMessage() }
                    if (prefs.handsFree) sleep(fill = false)
                }
                Step.Stop -> if (prefs.handsFree) sleep(fill = true) else stopListening(fill = true)
            }
        }
        if (prefs.handsFree && awake) bumpIdle()
        renderAll()
        if (restart && listening) restartListening()
    }

    // ---------------------------------------------------------------- listening

    private fun hasMic(): Boolean = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun askForMic() {
        info.text = "Allow the microphone in Afara settings."
        startActivity(Intent(this, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun startListening(wakeFirst: Boolean) {
        if (privateField || listening) return
        if (!hasMic()) {
            askForMic()
            return
        }
        translateOn = true
        awake = !wakeFirst || !prefs.handsFree
        listening = true
        val locale = AfaraLanguages.SPEECH_LOCALES[source]
        if (source != "auto" && locale != null && SpeechRecognizer.isRecognitionAvailable(this)) startPhoneRecognizer(locale) else startServerDictation()
        if (awake && prefs.handsFree) bumpIdle()
        renderAll()
    }

    /** Tapped stop: the message so far goes into the box when [fill] is true. */
    private fun stopListening(fill: Boolean) {
        listening = false
        awake = false
        idleJob?.cancel()
        val waiting = recognizer != null || dictation != null
        recognizer?.stopListening() // onResults/onError hand over the last words, then release it
        dictation?.stop() // sends the phrase in progress, then calls onDone
        if (fill && waiting) fillWhenDone = true else if (fill) scope.launch { fillBox() }
        if (::root.isInitialized) renderAll()
    }

    /** Leaving the field: stop at once, put nothing in. */
    private fun cancelListening() {
        listening = false
        awake = false
        idleJob?.cancel()
        fillWhenDone = false
        releaseRecognizer()
        dictation?.cancel()
        dictation = null
    }

    /** Called once the recognizer has delivered everything after a stop. */
    private fun finishAfterStop() {
        if (fillWhenDone) {
            fillWhenDone = false
            scope.launch { fillBox() }
        }
    }

    private fun restartListening() {
        val wasAwake = awake
        cancelListening()
        startListening(wakeFirst = prefs.handsFree && !wasAwake)
        awake = wasAwake || !prefs.handsFree
    }

    private fun bumpIdle() {
        idleJob?.cancel()
        idleJob = scope.launch {
            delay(SESSION_IDLE_MS)
            sleep(fill = true)
        }
    }

    /** Hands-free: finish this message and go back to waiting for "Hey Afara". */
    private fun sleep(fill: Boolean) {
        idleJob?.cancel()
        awake = false
        if (fill) scope.launch { fillBox() }
        renderAll()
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // Android 13+: keep one session running across pauses and get each phrase as a
            // segment, instead of restarting (and beeping) after every sentence. Recognizers
            // that do not support this ignore it and fall back to onResults.
            intent.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, SEGMENTED_SILENCE_MS)
        }
        rec.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
            override fun onPartialResults(partialResults: Bundle?) {}

            // Segmented sessions (Android 13+): one phrase at a time, no restart in between.
            override fun onSegmentResults(segmentResults: Bundle) {
                if (recognizer !== rec) return
                val said = segmentResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
                if (!said.isNullOrEmpty()) handleHeard(said, source)
            }

            override fun onEndOfSegmentedSession() {
                if (recognizer !== rec) return
                if (listening) {
                    rec.startListening(intent)
                } else {
                    releaseRecognizer()
                    finishAfterStop()
                }
            }

            override fun onResults(results: Bundle?) {
                if (recognizer !== rec) return
                val said = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
                if (!said.isNullOrEmpty()) handleHeard(said, source)
                if (listening && recognizer === rec) {
                    rec.startListening(intent)
                } else if (!listening) {
                    releaseRecognizer()
                    finishAfterStop()
                }
            }

            override fun onError(error: Int) {
                if (recognizer !== rec) return
                if (!listening) {
                    releaseRecognizer()
                    finishAfterStop()
                    return
                }
                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    rec.startListening(intent)
                    return
                }
                val message = when (error) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Allow the microphone in Afara settings."
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "The phone's speech service needs a connection."
                    else -> "Listening stopped (error $error)."
                }
                cancelListening()
                renderAll()
                info.text = message
            }
        })
        rec.startListening(intent)
    }

    /** Afara server dictation, for languages the phone cannot recognise (for example Yoruba) or "Detect". */
    private fun startServerDictation() {
        val field = currentInputEditorInfo?.fieldId
        lateinit var d: AfaraDictation
        d = AfaraDictation(engine().api, object : AfaraDictation.Listener {
            override fun onPhrase(lang: String?, text: String, out: Map<String, String>, missing: List<String>) {
                if (currentInputEditorInfo?.fieldId != field) return
                handleHeard(text, lang)
            }

            override fun onError(code: String, message: String) {
                info.text = message
            }

            override fun onDone() {
                if (dictation === d) dictation = null
                if (listening && dictation == null) {
                    listening = false
                    awake = false
                }
                finishAfterStop()
                renderAll()
            }
        })
        dictation = d
        d.start(source, emptyList()) // text only; Afara parses commands, then translates
    }

    // ---------------------------------------------------------------- helpers

    private fun dp(v: Int): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun pill(color: Int, radius: Int = 16) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
    }

    companion object {
        private const val SESSION_IDLE_MS = 15_000L
        private const val SEGMENTED_SILENCE_MS = 60_000L // a segmented session ends after a minute of quiet, then restarts

        private val WHATSAPP = setOf("com.whatsapp", "com.whatsapp.w4b")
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

        // Adire indigo, undyed cotton text, brass: the same palette as the web app.
        private val BG = Color.parseColor("#1C2363")
        private val KEY = Color.parseColor("#2C357F")
        private val KEY_ON = Color.parseColor("#3C4796")
        private val TEXT = Color.parseColor("#F4F5FA")
        private val MUTED = Color.parseColor("#AEB6E6")
        private val ACCENT = Color.parseColor("#3C4796")
        private val BRASS = Color.parseColor("#E2AA3C")
        private val DANGER = Color.parseColor("#B3261E")
    }
}
