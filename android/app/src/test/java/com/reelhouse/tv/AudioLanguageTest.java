package com.reelhouse.tv;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AudioLanguageTest {
    @Test
    public void englishIncludesIso639OneAndTwoCodes() {
        assertTrue(AudioLanguage.isEnglish("en", null));
        assertTrue(AudioLanguage.isEnglish("eng", null));
        assertTrue(AudioLanguage.isEnglish("en-US", null));
        assertTrue(AudioLanguage.isEnglish("eng_us", null));
        assertTrue(AudioLanguage.isEnglish(null, "English 5.1"));
    }

    @Test
    public void hindiAndEnglishDualAudioHasAnEnglishOption() {
        assertTrue(AudioLanguage.isForeign("hin", "(Movies4u.Foo)."));
        assertFalse(AudioLanguage.isForeign("eng", "(Movies4u.Foo)."));
        assertTrue(AudioLanguage.isEnglish("eng", "(Movies4u.Foo)."));
    }

    @Test
    public void unknownAudioIsNotMisclassifiedAsForeign() {
        assertFalse(AudioLanguage.isForeign(null, null));
        assertFalse(AudioLanguage.isForeign("und", "Audio"));
        assertFalse(AudioLanguage.isForeign("zxx", null));
    }

    @Test
    public void declaredForeignAudioAndLabelsAreDetected() {
        assertTrue(AudioLanguage.isForeign("hi", null));
        assertTrue(AudioLanguage.isForeign("hin", null));
        assertTrue(AudioLanguage.isForeign("es-MX", null));
        assertTrue(AudioLanguage.isForeign("und", "Hindi 5.1"));
        assertFalse(AudioLanguage.isForeign("und", "English 5.1"));
        assertFalse(AudioLanguage.isEnglish("hi", "English"));
        assertTrue(AudioLanguage.isForeign("hi", "English"));
    }
}
