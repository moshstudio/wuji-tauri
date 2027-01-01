buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:8.13.2")
        // keep-screen-on 0.1.4 仍使用 kotlinOptions，Kotlin 2.2 起会拒绝编译。
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.1.21")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
        maven("https://jitpack.io")
        
    }
}

tasks.register("clean").configure {
    delete("build")
}
