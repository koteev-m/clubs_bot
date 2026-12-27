import org.gradle.api.initialization.resolve.RepositoriesMode

rootProject.name = "buildSrc"

pluginManagement {
    repositories {
        // Only the bounded Maven 429 fallback changes the Kotlin classpath order.
        if (providers.environmentVariable("CLB_KOTLIN_MIRROR").orNull == "1") {
            maven("https://maven-central.storage-download.googleapis.com/maven2") {
                content {
                    includeVersionByRegex("org\\.jetbrains\\.kotlin", ".+", "2\\.2\\.20")
                }
            }
        }
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        if (providers.environmentVariable("CLB_KOTLIN_MIRROR").orNull == "1") {
            maven("https://maven-central.storage-download.googleapis.com/maven2") {
                content {
                    includeVersionByRegex("org\\.jetbrains\\.kotlin", ".+", "2\\.2\\.20")
                }
            }
        }
        mavenCentral()
    }
}
