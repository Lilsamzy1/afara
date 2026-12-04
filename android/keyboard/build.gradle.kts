import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.afara.keyboard"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.afara.keyboard"
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }
    // Release signing for Google Play. Set these as environment variables (or in
    // ~/.gradle/gradle.properties). Without them, only debug builds are signed.
    val keystorePath = System.getenv("AFARA_KEYSTORE_FILE") ?: (findProperty("AFARA_KEYSTORE_FILE") as String?)
    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("AFARA_KEYSTORE_PASSWORD") ?: (findProperty("AFARA_KEYSTORE_PASSWORD") as String?)
                keyAlias = System.getenv("AFARA_KEY_ALIAS") ?: (findProperty("AFARA_KEY_ALIAS") as String?)
                keyPassword = System.getenv("AFARA_KEY_PASSWORD") ?: (findProperty("AFARA_KEY_PASSWORD") as String?)
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (keystorePath != null) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(project(":sdk"))
}
