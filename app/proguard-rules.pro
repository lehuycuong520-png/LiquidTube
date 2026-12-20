# Keep WebView JS Bridge
-keepclassmembers class com.personal.ytliquid.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*

# Keep NewPipeExtractor & Rhino JS engine reflection classes
-keep class org.schabi.newpipe.extractor.** { *; }
-dontwarn org.schabi.newpipe.extractor.**
-keep class org.mozilla.javascript.** { *; }
-dontwarn org.mozilla.javascript.**

# Keep Media3
-dontwarn androidx.media3.**
