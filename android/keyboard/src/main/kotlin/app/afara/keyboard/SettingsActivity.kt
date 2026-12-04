package app.afara.keyboard

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.util.TypedValue
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import app.afara.sdk.AfaraLanguages

/** Afara settings: server, languages, microphone and enabling the keyboard. */
class SettingsActivity : Activity() {

    private lateinit var prefs: Prefs
    private val checks = LinkedHashMap<String, CheckBox>()
    private lateinit var micStatus: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)

        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(32))
        }
        val scroll = ScrollView(this).apply { addView(col) }
        // Apps targeting Android 15+ draw edge to edge: keep content clear of the status and navigation bars.
        scroll.setOnApplyWindowInsetsListener { v, insets ->
            val (top, bottom) = systemBars(insets)
            v.setPadding(0, top, 0, bottom)
            insets
        }
        setContentView(scroll)

        col.addView(title("Afara"))
        col.addView(body("Type or speak in any language. Get up to five at once. Free and open source."))

        // 1. Turn the keyboard on
        col.addView(heading("1. Turn on the keyboard"))
        col.addView(body("Switch on \"Afara Keyboard\", then choose it from the keyboard button while typing."))
        col.addView(button("Open keyboard settings") { startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS)) })

        // 2. Microphone
        col.addView(heading("2. Microphone"))
        micStatus = body("")
        col.addView(micStatus)
        col.addView(button("Allow microphone") { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC) })
        updateMicStatus()

        // 3. Server
        col.addView(heading("3. Afara server"))
        col.addView(body("Needed for Yoruba, for detecting the language, and for languages not yet downloaded to this phone. Common languages work on the phone without it."))
        val url = EditText(this).apply {
            hint = "https://your-afara-server"
            setText(prefs.serverUrl)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            isSingleLine = true
        }
        col.addView(url)
        val key = EditText(this).apply {
            hint = "Free API key (optional)"
            setText(prefs.apiKey)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSingleLine = true
        }
        col.addView(key)

        // 4. Languages
        col.addView(heading("4. I write or speak in"))
        val codes = listOf("auto") + AfaraLanguages.ALL.map { it.code }
        val labels = listOf("Detect language") + AfaraLanguages.ALL.map { "${it.name} (${it.native})" }
        val spinner = Spinner(this).apply {
            adapter = ArrayAdapter(this@SettingsActivity, android.R.layout.simple_spinner_dropdown_item, labels)
            setSelection(codes.indexOf(prefs.source).coerceAtLeast(0))
        }
        col.addView(spinner)

        col.addView(heading("5. Translate into (up to ${AfaraLanguages.MAX_TARGETS})"))
        val chosen = prefs.targets.toMutableList()
        for (lang in AfaraLanguages.ALL.sortedWith(compareByDescending<AfaraLanguages.Language> { it.launch }.thenBy { it.name })) {
            val box = CheckBox(this).apply {
                text = "${lang.name} (${lang.native})"
                isChecked = lang.code in chosen
                setOnCheckedChangeListener { view, checked ->
                    if (checked && lang.code !in chosen) {
                        if (chosen.size >= AfaraLanguages.MAX_TARGETS) {
                            view.isChecked = false
                            Toast.makeText(this@SettingsActivity, "You can pick up to ${AfaraLanguages.MAX_TARGETS} languages.", Toast.LENGTH_SHORT).show()
                        } else {
                            chosen.add(lang.code)
                        }
                    } else if (!checked) {
                        chosen.remove(lang.code)
                    }
                }
            }
            checks[lang.code] = box
            col.addView(box)
        }

        col.addView(heading("6. Style"))
        val styles = RadioGroup(this).apply { orientation = RadioGroup.HORIZONTAL }
        val natural = RadioButton(this).apply { text = "Natural"; id = ID_NATURAL }
        val literal = RadioButton(this).apply { text = "Literal"; id = ID_LITERAL }
        styles.addView(natural)
        styles.addView(literal)
        styles.check(if (prefs.style == "literal") ID_LITERAL else ID_NATURAL)
        col.addView(styles)

        col.addView(button("Save") {
            val server = url.text.toString().trim()
            if (server.isNotEmpty() && !server.startsWith("https://") && !server.startsWith("http://")) {
                Toast.makeText(this, "The server address must start with https://", Toast.LENGTH_LONG).show()
                return@button
            }
            if (chosen.isEmpty()) {
                Toast.makeText(this, "Pick at least one language to translate into.", Toast.LENGTH_LONG).show()
                return@button
            }
            prefs.serverUrl = server
            prefs.apiKey = key.text.toString()
            prefs.source = codes[spinner.selectedItemPosition]
            prefs.targets = chosen
            prefs.style = if (styles.checkedRadioButtonId == ID_LITERAL) "literal" else "natural"
            Toast.makeText(this, "Saved.", Toast.LENGTH_SHORT).show()
        })

        col.addView(body("Afara stores nothing you type or say. Password and number fields are never translated."))
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_MIC) updateMicStatus()
    }

    /** Top and bottom system-bar heights, on every supported Android version. */
    @Suppress("DEPRECATION")
    private fun systemBars(insets: WindowInsets): Pair<Int, Int> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bars = insets.getInsets(WindowInsets.Type.systemBars())
            bars.top to bars.bottom
        } else {
            insets.systemWindowInsetTop to insets.systemWindowInsetBottom
        }

    private fun updateMicStatus() {
        val granted = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        micStatus.text = if (granted) "Microphone allowed. Tap the mic key to dictate." else "Needed for dictation. Typing works without it."
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun title(text: String) = TextView(this).apply {
        this.text = text
        textSize = 28f
        setTypeface(typeface, Typeface.BOLD)
    }

    private fun heading(text: String) = TextView(this).apply {
        this.text = text
        textSize = 17f
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(22), 0, dp(6))
    }

    private fun body(text: String) = TextView(this).apply {
        this.text = text
        textSize = 15f
        setPadding(0, dp(2), 0, dp(6))
    }

    private fun button(text: String, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        isAllCaps = false
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        setOnClickListener { onClick() }
    }

    companion object {
        private const val REQ_MIC = 1
        private const val ID_NATURAL = 101
        private const val ID_LITERAL = 102
    }
}
