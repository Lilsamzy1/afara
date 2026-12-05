package app.afara.sdk

import app.afara.sdk.AfaraCommands.Step
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Same cases as server/test/commands.test.js, so web and Android understand the same sentences. */
class AfaraCommandsTest {
    private fun steps(text: String) = AfaraCommands.parse(text).filter { it != Step.Wake }
    private fun langs(text: String) = steps(text).mapNotNull {
        when (it) {
            is Step.Source -> "source" to it.lang
            is Step.Target -> "target" to it.lang
            else -> null
        }
    }

    @Test fun mainExample() {
        assertEquals(
            listOf(Step.Source("en"), Step.Target("ja"), Step.Text("I will see you tomorrow at 6.")),
            steps("Hey Afara, I'm gonna dictate in English. Send it in Japanese. I will see you tomorrow at 6."),
        )
    }

    @Test fun noPunctuation() {
        assertEquals(
            listOf(Step.Source("en"), Step.Target("ja"), Step.Text("i want to meet you")),
            steps("hey afara im dictating in english send it in japanese i want to meet you"),
        )
    }

    @Test fun waysOfSettingLanguages() {
        val cases = listOf(
            "Hey Afara, English to Yoruba." to listOf("source" to "en", "target" to "yo"),
            "Hey Afara, translate to French." to listOf("target" to "fr"),
            "Hey Afara, switch to Spanish." to listOf("target" to "es"),
            "Hey Afara, change the language to Japanese" to listOf("target" to "ja"),
            "Hey Afara, Japanese." to listOf("target" to "ja"),
            "Hey Afara, from French into English" to listOf("source" to "fr", "target" to "en"),
            "Hey Afara, I'll speak Yoruba and write it in French" to listOf("source" to "yo", "target" to "fr"),
            "Hey Afara, I'm writing in Spanish, put it in English" to listOf("source" to "es", "target" to "en"),
            "Hey Afara, write it in Yoruba" to listOf("target" to "yo"),
            "Hey Afara, send this message in Chinese" to listOf("target" to "zh"),
            "Hey Afara, Brazilian? no, Portuguese" to emptyList(),
            "Hey Afara, send it in japonais" to listOf("target" to "ja"),
            "Hey Afara, dictate in Yorùbá, send in Français" to listOf("source" to "yo", "target" to "fr"),
            "Hey Afara, send it in 日本語" to listOf("target" to "ja"),
            "Hey Afara, speak in Bahasa Indonesia" to listOf("source" to "id"),
            "Ok Afara, in German please" to listOf("target" to "de"),
        )
        for ((said, expected) in cases) assertEquals(said, expected, langs(said))
    }

    @Test fun settingALanguageNeverSends() {
        assertFalse(steps("Hey Afara, send it in Japanese").contains(Step.Send))
        for (said in listOf("Hey Afara, send.", "Hey Afara send it", "hey afara send it now", "Hey Afara, send please")) {
            assertEquals(said, listOf(Step.Send), steps(said))
        }
    }

    @Test fun messageThenCommand() {
        assertEquals(listOf(Step.Text("See you tomorrow, don't be late."), Step.Send), steps("See you tomorrow, don't be late. Hey Afara, send."))
        assertEquals(
            listOf(Step.Text("first part"), Step.NewLine, Step.Text("second part")),
            steps("first part hey afara new line second part"),
        )
        assertEquals(
            listOf(Step.Target("fr"), Step.Text("Bonjour à tous."), Step.Send),
            steps("Hey Afara, switch to French. Bonjour à tous. Hey Afara, send"),
        )
    }

    @Test fun editingAndStopping() {
        assertEquals(listOf(Step.Delete), steps("Hey Afara, delete that"))
        assertEquals(listOf(Step.Delete), steps("Hey Afara scratch that"))
        assertEquals(listOf(Step.Stop), steps("Hey Afara, stop listening"))
        assertEquals(listOf(Step.Stop), steps("Hey Afara, that's all"))
        assertEquals(listOf(Step.Cancel), steps("Hey Afara, cancel"))
        assertEquals(listOf(Step.NewLine), steps("Hey Afara, new paragraph"))
    }

    @Test fun recognizerSpellings() {
        for (said in listOf("hey a fara switch to french", "Hey Afar a, switch to French", "Hi aphara switch to French", "okay afra switch to french", "Afara, switch to French")) {
            assertEquals(said, listOf(Step.Target("fr")), steps(said))
        }
    }

    @Test fun ordinarySpeechLeftAlone() {
        assertEquals(listOf(Step.Text("I love speaking English and Japanese at work")), steps("I love speaking English and Japanese at work"))
        assertEquals(listOf(Step.Text("We are building Afara, switch to French later")), steps("We are building Afara, switch to French later"))
        assertEquals(emptyList<Step>(), steps(""))
        assertEquals(listOf(Step.Target("ja"), Step.Text("English food is great.")), steps("Hey Afara, send it in Japanese. English food is great."))
    }

    @Test fun helpers() {
        assertTrue(AfaraCommands.startsWithWake("Hey Afara, send"))
        assertFalse(AfaraCommands.startsWithWake("hello there"))
        assertEquals("ja", AfaraCommands.languageFromName("Japanese"))
        assertEquals("yo", AfaraCommands.languageFromName("Yorùbá"))
        assertEquals("id", AfaraCommands.languageFromName("bahasa indonesia"))
        assertNull(AfaraCommands.languageFromName("Klingon"))
    }

    @Test fun otherLanguages() {
        assertEquals(listOf(Step.Target("ja"), Step.Text("On se voit demain.")), steps("Afara, envoie-le en japonais. On se voit demain."))
        assertEquals(
            listOf(Step.Source("fr"), Step.Target("en"), Step.Text("Bonjour à tous")),
            steps("Hey Afara, je parle français, envoie-le en anglais. Bonjour à tous"),
        )
        assertEquals(listOf(Step.Target("fr"), Step.Text("Nos vemos mañana")), steps("Afara, envíalo en francés. Nos vemos mañana"))
        assertEquals(listOf(Step.Source("es"), Step.Target("ja")), steps("Afara, hablo español, envíalo en japonés"))
        assertEquals(listOf(Step.Target("fr"), Step.Text("Ẹ káàárọ̀")), steps("Afara, fi ránṣẹ́ ní Faransé. Ẹ káàárọ̀"))
        assertEquals(listOf(Step.Source("yo"), Step.Target("en")), steps("Afara, mo ń sọ Yorùbá, fi ránṣẹ́ ní Gẹ̀ẹ́sì"))
        assertEquals(listOf(Step.Target("ja"), Step.Text("こんにちは")), steps("アファラ、日本語で送って。こんにちは"))
        assertEquals(listOf(Step.Source("en"), Step.Target("fr")), steps("アファラ、英語で話します。フランス語で送って。"))
        val single = listOf(
            "afara envoie" to Step.Send, "Afara, nouvelle ligne" to Step.NewLine, "Afara, efface ça" to Step.Delete, "Afara, annule" to Step.Cancel,
            "Afara, envía" to Step.Send, "Afara, nueva línea" to Step.NewLine, "Afara, borra eso" to Step.Delete, "Afara, cancela" to Step.Cancel,
            "Afara, ránṣẹ́" to Step.Send, "Afara, ìlà tuntun" to Step.NewLine, "Afara, dúró" to Step.Stop, "Afara, fagilé" to Step.Cancel,
            "アファラ、送って" to Step.Send, "アファラ、改行" to Step.NewLine, "アファラ、消して" to Step.Delete, "ヘイ、アファラ、キャンセル" to Step.Cancel,
        )
        for ((said, step) in single) assertEquals(said, listOf(step), steps(said))
    }

    @Test fun foreignWordsLeaveMessagesAlone() {
        assertEquals(
            listOf(Step.Target("ja"), Step.Text("Je vais envoyer le dossier en mai.")),
            steps("Hey Afara, send it in Japanese. Je vais envoyer le dossier en mai."),
        )
    }
}
