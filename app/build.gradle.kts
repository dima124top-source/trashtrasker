
plugins {
    alias(libs.plugins.android.application)
}

val betaUrl = providers.gradleProperty("betaUrl").orNull
val betaKey = providers.gradleProperty("betaKey").orNull ?: ""
if (betaUrl != null) {
    layout.buildDirectory.set(rootProject.layout.projectDirectory.dir("build/android-beta"))
    require(betaUrl.matches(Regex("https://[a-z0-9-]+[.]((app[.])?lhr[.]life|localhost[.]run)/")))
    require(betaKey.matches(Regex("[a-f0-9]{64}")))
}
val useLan = betaUrl == null && file("src/lan/res/raw/rig.crt").isFile && !providers.gradleProperty("usbOnly").isPresent
val trackerUrl = betaUrl ?: if (useLan) "https://192.168.31.138:8443/" else "http://127.0.0.1:15052/"

android {
    if (betaUrl != null) buildTypes.getByName("debug").applicationIdSuffix = ".beta"
    if (useLan) sourceSets.getByName("debug").res.srcDir("src/lan/res")
    namespace = "com.example.trashtrasker"
    compileSdk = 36 // Исправлено: просто присваивание значения

    defaultConfig { // Вынесено из buildFeatures
        applicationId = "com.example.trashtrasker"
        buildConfigField("String", "BETA_KEY", "\"$betaKey\"")
        minSdk = 23
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "SERVER_URL", "\"http://127.0.0.1:15052/\"")

        // Исправлено: buildConfigField использует запятые, а не точку с запятой
        buildConfigField("String", "MAPTILER_API_KEY", "\"${System.getenv("MAPTILER_API_KEY") ?: ""}\"")
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
    }
    buildTypes {
        getByName("debug") {
            buildConfigField("String", "SERVER_URL", "\"$trackerUrl\"")
        }
        getByName("release") { // Исправлено для Kotlin DSL
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
}

dependencies {
    val lifecycle_version = "2.8.7"
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    implementation("com.squareup.retrofit2:retrofit:2.9.0")
    implementation("com.squareup.retrofit2:converter-gson:2.9.0")

    implementation("androidx.credentials:credentials:1.2.2")
    implementation("androidx.credentials:credentials-play-services-auth:1.2.2")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")


    implementation("androidx.lifecycle:lifecycle-runtime-ktx:${lifecycle_version}")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:${lifecycle_version}")

    implementation("org.maplibre.gl:android-sdk:11.13.5")


    implementation("com.squareup.retrofit2:retrofit:2.9.0")
    implementation("com.squareup.retrofit2:converter-gson:2.9.0")

    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.7.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.7.0")

    implementation("androidx.activity:activity-ktx:1.9.0")

    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")

    implementation("com.google.android.material:material:1.11.0")
    implementation("com.google.android.gms:play-services-location:21.0.1")
    implementation("com.squareup.okhttp3:logging-interceptor:4.10.0")

    implementation("io.socket:socket.io-client:2.0.0") {
        exclude(group = "org.json", module = "json")
    }
}
