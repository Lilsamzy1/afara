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
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import app.afara.sdk.AfaraLanguages

/** Afara settings: server, languages, microphone and enabling the keyboard. */
class SettingsActivity : Activity() {

    private lateinit var prefs: Prefs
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
        col.addView(body("Speak or type in your language. Send it in theirs. Free and open source."))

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
        col.addView(body("Needed for Yoruba, for detecting your language, and for languages not yet downloaded to this phone. Common languages translate on the phone without it."))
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
        col.addView(heading("4. I speak or type in"))
        val sourceCodes = listOf("auto") + AfaraLanguages.ALL.map { it.code }
        val sourceLabels = listOf("Detect it for me") + AfaraLanguages.ALL.map { "${it.name} (${it.native})" }
        val sourceSpinner = Spinner(this).apply {
            adapter = ArrayAdapter(this@SettingsActivity, android.R.layout.simple_spinner_dropdown_item, sourceLabels)
            setSelection(sourceCodes.indexOf(prefs.source).coerceAtLeast(0))
        }
        col.addView(sourceSpinner)

        col.addView(heading("5. Send it in"))
        val targetCodes = AfaraLanguages.ALL.map { it.code }
        val targetLabels = AfaraLanguages.ALL.map { "${it.name} (${it.native})" }
        val targetSpinner = Spinner(this).apply {
            adapter = ArrayAdapter(this@SettingsActivity, android.R.layout.simple_spinner_dropdown_item, targetLabels)
            setSelection(targetCodes.indexOf(prefs.target).coerceAtLeast(0))
        }
        col.addView(targetSpinner)
        col.addView(body("You can also change both by voice: “Hey Afara, I’m dictating in English, send it in Japanese.”"))

        col.addView(heading("6. Hands-free"))
        val handsFree = CheckBox(this).apply {
            text = "Listen for “Hey Afara” while the keyboard is open"
            isChecked = prefs.handsFree
        }
        col.addView(handsFree)
        col.addView(body("Afara listens only while its keyboard is on screen, never in the background. Some phones play a short sound each time listening restarts."))
        val enterToSend = CheckBox(this).apply {
            text = "Send by pressing Enter in apps without a Send key"
            isChecked = prefs.enterToSend
        }
        col.addView(enterToSend)
        col.addView(body("Turn this on for WhatsApp only if WhatsApp's \"Enter is send\" setting is on; otherwise Enter adds a new line."))

        col.addView(button("Save") {
            val server = url.text.toString().trim()
            if (server.isNotEmpty() && !server.startsWith("https://") && !server.startsWith("http://")) {
                Toast.makeText(this, "The server address must start with https://", Toast.LENGTH_LONG).show()
                return@button
            }
            prefs.serverUrl = server
            prefs.apiKey = key.text.toString()
            prefs.source = sourceCodes[sourceSpinner.selectedItemPosition]
            prefs.target = targetCodes[targetSpinner.selectedItemPosition]
            prefs.handsFree = handsFree.isChecked
            prefs.enterToSend = enterToSend.isChecked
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
    }
}
