package com.reelhouse.tv;

import java.util.Locale;
import java.util.regex.Pattern;

/** Language classification shared by Media3's audio-track safety checks. */
final class AudioLanguage {
    private static final Pattern ENGLISH_LABEL = Pattern.compile("(?i).*\\benglish\\b.*");
    private static final Pattern FOREIGN_LABEL = Pattern.compile(
        "(?i).*\\b(?:spanish|espanol|castellano|hindi|tamil|telugu|french|german|portuguese|"
            + "italian|russian|japanese|korean|chinese|mandarin|arabic|bengali|malayalam|"
            + "kannada|marathi|punjabi|urdu|thai|vietnamese|indonesian|turkish|polish)\\b.*"
    );

    private AudioLanguage() {}

    static boolean isEnglish(String language, String label) {
        String normalized = normalize(language);
        if (!isUnknown(normalized)) {
            return normalized.equals("en")
                || normalized.equals("eng")
                || normalized.startsWith("en-")
                || normalized.startsWith("eng-");
        }
        return label != null && ENGLISH_LABEL.matcher(label).matches();
    }

    static boolean isForeign(String language, String label) {
        if (isEnglish(language, label)) return false;
        String normalized = normalize(language);
        if (!normalized.isEmpty()
            && !normalized.equals("und")
            && !normalized.equals("unk")
            && !normalized.equals("unknown")
            && !normalized.equals("mis")
            && !normalized.equals("zxx")
            && !normalized.equals("null")
            && !normalized.equals("none")) {
            return true;
        }
        return label != null && FOREIGN_LABEL.matcher(label).matches();
    }

    private static boolean isUnknown(String normalized) {
        return normalized.isEmpty()
            || normalized.matches("(?:und|unk|unknown|mis|zxx|null|none)(?:-.*)?");
    }

    private static String normalize(String language) {
        return language == null ? "" : language.trim().toLowerCase(Locale.US).replace('_', '-');
    }
}
