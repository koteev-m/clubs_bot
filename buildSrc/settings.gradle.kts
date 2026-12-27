import org.gradle.api.initialization.resolve.RepositoriesMode

rootProject.name = "buildSrc"

pluginManagement {
    repositories {
        // kotlin-dsl stays on the portal. Prefer the mirror for its Kotlin classpath.
        maven("https://maven-central.storage-download.googleapis.com/maven2") {
            content {
                includeVersionByRegex("org\\.jetbrains\\.kotlin", ".+", "2\\.2\\.20")
            }
        }
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        maven("https://maven-central.storage-download.googleapis.com/maven2") {
            content {
                includeVersionByRegex("org\\.jetbrains\\.kotlin", ".+", "2\\.2\\.20")
            }
        }
        mavenCentral()
    }
}
