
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

// Reuse the panel's local OSM geometry when the online style cannot load.
val offlineAssets = layout.buildDirectory.dir("generated/offlineMap")
val generateTownStyle by tasks.registering {
    val townFile = rootProject.file("admin/public/town.json")
    val styleFile = offlineAssets.map { it.file("town-style.json") }
    inputs.file(townFile)
    outputs.file(styleFile)
    doLast {
        val town = groovy.json.JsonSlurper().parse(townFile) as Map<*, *>
        val sources = mutableMapOf<String, Any>()
        val layers = mutableListOf<Map<String, Any>>()
        layers.add(mapOf("id" to "land", "type" to "background", "paint" to mapOf("background-color" to "#e6f1db")))
        fun layer(key: String, color: String, width: Double? = null) {
            val paths = if (key == "river") listOf(town[key]) else town[key] as List<*>
            val shapes = paths.mapNotNull { path ->
                val coords = (path as List<*>).map { (it as List<*>).reversed() }.toMutableList()
                if (width != null) return@mapNotNull coords.takeIf { it.size >= 2 }
                if (coords.size < 3) return@mapNotNull null
                if (coords.first() != coords.last()) coords.add(coords.first())
                listOf(coords)
            }
            val geometry = mapOf("type" to if (width == null) "MultiPolygon" else "MultiLineString", "coordinates" to shapes)
            sources[key] = mapOf("type" to "geojson", "data" to mapOf("type" to "Feature", "properties" to emptyMap<String,String>(), "geometry" to geometry))
            val paint = if (width == null) mapOf("fill-color" to color) else mapOf("line-color" to color, "line-width" to width)
            layers.add(mapOf("id" to key, "source" to key, "type" to if (width == null) "fill" else "line",
                "minzoom" to if (key == "houses") 14 else 0, "paint" to paint))
        }
        layer("green","#cce6bc")
        layer("blocks","#f4f0e7")
        layer("river","#95cef2")
        layer("islands","#cee6b7")
        layer("streets","#ffffff",2.5)
        layer("roads","#e6b962",4.0)
        layer("houses","#d4cfc2")
        styleFile.get().asFile.apply {
            parentFile.mkdirs()
            writeText(groovy.json.JsonOutput.toJson(mapOf("version" to 8,"sources" to sources,"layers" to layers)))
        }
    }
}

android {
    sourceSets.getByName("main").assets.srcDir(offlineAssets.get().asFile)
    tasks.named("preBuild").configure { dependsOn(generateTownStyle) }
    if (betaUrl != null) buildTypes.getByName("debug").applicationIdSuffix = ".beta"
    if (useLan) sourceSets.getByName("debug").res.srcDir("src/lan/res")
    namespace = "com.example.trashtrasker"
    compileSdk = 36 // Исправлено: просто присваивание значения

    defaultConfig { // Вынесено из buildFeatures
        applicationId = "com.example.trashtrasker"
        buildConfigField("String", "BETA_KEY", "\"$betaKey\"")
        minSdk = 23
        targetSdk = 36
        versionCode = 2
        versionName = "0.5.0-beta"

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
