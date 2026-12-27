import org.gradle.api.initialization.resolve.RepositoriesMode

rootProject.name = "bot_for_add_prod"

pluginManagement {
    repositories {
        // Match buildSrc for Kotlin only. Keep the existing order for other coordinates.
        maven("https://maven-central.storage-download.googleapis.com/maven2") {
            content {
                includeVersionByRegex("org\\.jetbrains\\.kotlin", ".+", "2\\.2\\.20")
            }
        }
        gradlePluginPortal()
        mavenCentral()
        // Retain the existing fallback scope for other JetBrains and Ktor modules.
        maven("https://maven-central.storage-download.googleapis.com/maven2") {
            content {
                includeGroupByRegex("org\\.jetbrains(\\..+)?")
                includeGroup("io.ktor")
            }
        }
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
        maven("https://maven-central.storage-download.googleapis.com/maven2") {
            content {
                includeGroupByRegex("org\\.jetbrains(\\..+)?")
                includeGroup("io.ktor")
            }
        }
    }
}

enableFeaturePreview("TYPESAFE_PROJECT_ACCESSORS")

include(
    "app-bot",
    "core-domain",
    "core-data",
    "core-telemetry",
    "core-security",
    "core-testing",
    "tools:perf",
)
