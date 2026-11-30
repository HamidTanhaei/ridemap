// The background-geolocation plugin ships a Gradle file written for AGP 8;
// Capacitor 9 uses AGP 9, which rejects it. Replace it with a modern equivalent.
import { existsSync, writeFileSync } from 'node:fs';
const f = 'node_modules/@capacitor-community/background-geolocation/android/build.gradle';
if (existsSync(f)) {
  writeFileSync(f, `ext {
    androidxAppCompatVersion = project.hasProperty('androidxAppCompatVersion') ? rootProject.ext.androidxAppCompatVersion : '1.8.0'
    androidxLocalbroadcastmanagerVersion = '1.1.0'
    playServicesLocationVersion = '21.3.0'
}

apply plugin: 'com.android.library'

android {
    namespace = "com.equimaps.capacitor_background_geolocation"
    compileSdk = rootProject.ext.compileSdkVersion
    defaultConfig {
        minSdkVersion rootProject.ext.minSdkVersion
    }
    buildTypes {
        release {
            minifyEnabled false
        }
    }
    compileOptions {
        sourceCompatibility JavaVersion.VERSION_21
        targetCompatibility JavaVersion.VERSION_21
    }
    lint {
        abortOnError = false
    }
}

repositories {
    google()
    mavenCentral()
}

dependencies {
    implementation fileTree(dir: 'libs', include: ['*.jar'])
    implementation project(':capacitor-android')
    implementation "androidx.appcompat:appcompat:$androidxAppCompatVersion"
    implementation "androidx.localbroadcastmanager:localbroadcastmanager:$androidxLocalbroadcastmanagerVersion"
    implementation "com.google.android.gms:play-services-location:$playServicesLocationVersion"
}
`);
  console.log('patched', f);
}
