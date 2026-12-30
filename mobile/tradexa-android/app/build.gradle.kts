plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

android {
    namespace = "com.tradexa.mobile"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.tradexa.mobile"
        minSdk = 26
        targetSdk = 35
        versionCode = 6
        versionName = "1.0.4"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("boolean", "FIREBASE_CONFIGURED", "false")
        buildConfigField("String", "BUILD_LABEL", "\"1.0.4\"")
        val manifestKey = File(System.getenv("USERPROFILE") ?: "", ".tradexa/signing/manifest-public.spki")
        val manifestUrl = File(System.getenv("USERPROFILE") ?: "", ".tradexa/signing/manifest-url.txt")
        val publicKey = if (manifestKey.isFile) manifestKey.readText().trim() else ""
        val updateUrl = if (manifestUrl.isFile) manifestUrl.readText().trim() else ""
        buildConfigField("String", "UPDATE_MANIFEST_PUBLIC_KEY", "\"${publicKey.replace("\"", "")}\"")
        buildConfigField("String", "UPDATE_MANIFEST_URL", "\"${updateUrl.replace("\"", "")}\"")
    }

    val releaseStore = System.getenv("TRADEXA_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }
    val releaseStorePassword = System.getenv("TRADEXA_KEYSTORE_PASSWORD")?.takeIf { it.isNotBlank() }
    val releaseKeyPassword = System.getenv("TRADEXA_KEY_PASSWORD")?.takeIf { it.isNotBlank() }
    val releaseAlias = System.getenv("TRADEXA_KEY_ALIAS")?.takeIf { it.isNotBlank() } ?: "tradexa-release"
    signingConfigs {
        if (releaseStore != null && releaseStorePassword != null && releaseKeyPassword != null) {
            create("permanent") {
                storeFile = file(releaseStore)
                storePassword = releaseStorePassword
                keyAlias = releaseAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("permanent")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.core.splashscreen)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime)
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.androidx.navigation.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons)
    implementation(libs.kotlinx.coroutines)
    implementation(libs.kotlinx.serialization)
    implementation(libs.retrofit)
    implementation(libs.retrofit.serialization)
    implementation(libs.okhttp)
    implementation(libs.room.runtime)
    implementation(libs.room.ktx)
    ksp(libs.room.compiler)
    implementation(libs.datastore)
    implementation(libs.security.crypto)
    implementation(libs.work.runtime)
    debugImplementation(libs.androidx.compose.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test)
}
