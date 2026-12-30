import net.ltgt.gradle.flyway.FlywayExtension
import net.ltgt.gradle.flyway.tasks.FlywayTask
import org.gradle.api.GradleException
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    kotlin("jvm")
    kotlin("plugin.serialization")
    id("net.ltgt.flyway") version "0.2.0"
}

java {
    toolchain {
        languageVersion.set(JavaLanguageVersion.of(21))
    }
}

tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_21)
        freeCompilerArgs.add("-Xjsr305=strict")
    }
}

/**
 * Настройки источников БД для flyway plugin (использует ENV или Gradle properties).
 */
val databaseUrlProvider =
    providers
        .environmentVariable("DATABASE_URL")
        .orElse(providers.gradleProperty("DATABASE_URL"))
val databaseUserProvider =
    providers
        .environmentVariable("DATABASE_USER")
        .orElse(providers.gradleProperty("DATABASE_USER"))
val databasePasswordProvider =
    providers
        .environmentVariable("DATABASE_PASSWORD")
        .orElse(providers.gradleProperty("DATABASE_PASSWORD"))

/**
 * Выбор вендора (для layout миграций): common + vendor.
 */
val dbUrl = databaseUrlProvider.orNull
val dbVendor =
    (providers.gradleProperty("dbVendor").orNull)
        ?: when {
            dbUrl?.startsWith("jdbc:h2", ignoreCase = true) == true -> "h2"
            dbUrl?.startsWith("jdbc:postgresql", ignoreCase = true) == true -> "postgresql"
            else -> "postgresql"
        }

val migrationLocationDirs =
    listOf(
        layout.projectDirectory.dir("src/main/resources/db/migration/common"),
        layout.projectDirectory.dir("src/main/resources/db/migration/$dbVendor"),
    )

/**
 * Конфигурация net.ltgt.flyway плагина.
 * Обрати внимание: flyway.locations указываем на filesystem:… для predictable CI.
 */
flyway {
    databaseUrlProvider.orNull?.let { url.set(it) }
    databaseUserProvider.orNull?.let { user.set(it) }
    databasePasswordProvider.orNull?.let { password.set(it) }
    val migrationLocations =
        migrationLocationDirs.joinToString(",") { "filesystem:${it.asFile.absolutePath}" }
    configuration.putAll(mapOf("flyway.locations" to migrationLocations))
}

val flywayExtension = extensions.getByType<FlywayExtension>()
flywayExtension.migrationLocations.setFrom(migrationLocationDirs.map { it.asFile })

/**
 * Pre-flight валидация наличия переменных для задач flyway.
 */
tasks.withType<FlywayTask>().configureEach {
    doFirst("validateFlywayDatabaseConfiguration") {
        val missing =
            buildList {
                if (flywayExtension.url.orNull.isNullOrBlank()) add("DATABASE_URL")
                if (flywayExtension.user.orNull.isNullOrBlank()) add("DATABASE_USER")
                if (flywayExtension.password.orNull == null) add("DATABASE_PASSWORD")
            }
        if (missing.isNotEmpty()) {
            throw GradleException(
                "Missing required environment variables for Flyway migrations: " +
                    missing.joinToString(", ") +
                    ". Provide them via environment variables or Gradle properties.",
            )
        }
    }
}

dependencies {
    // Доменные
    implementation(projects.coreDomain)
    implementation("org.bouncycastle:bcprov-jdk18on:1.80.2")

    // Exposed + JDBC pool
    implementation(libs.exposed.core)
    implementation(libs.exposed.dao)
    implementation(libs.exposed.jdbc)
    implementation(libs.exposed.json)
    implementation(libs.exposed.java.time)
    implementation(libs.hikari)

    // Flyway (runtime приложения) — core + модуль Postgres (ВАЖНО для PG16+)
    implementation(platform(libs.jackson.bom))
    implementation(libs.flyway.core)
    implementation(libs.flyway.pg)
    implementation(libs.postgres)

    // JSON
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.micrometer.core)

    // H2's parity trigger is compiled once; PostgreSQL runtime does not load this optional adapter.
    compileOnly(libs.h2)

    // Тесты
    testImplementation(libs.junit.jupiter)
    testImplementation(libs.kotest.runner)
    testImplementation(libs.kotest.assertions)
    testImplementation(libs.mockk)
    testImplementation(libs.h2)
    testImplementation(projects.coreTesting)
    testImplementation(libs.testcontainers.postgresql)
    testImplementation(libs.testcontainers.junit)

    // Зависимости для Gradle flyway-плагина (задач flywayMigrate/flywayInfo/etc.)
    flyway(platform(libs.jackson.bom))
    flyway(libs.flyway.core)
    flyway(libs.flyway.pg)
    flyway(libs.postgres)
    flyway(libs.h2)
}

tasks.test {
    useJUnitPlatform()
    // The unit job runs the complement of the it tag with the same core-data Flyway settings.
    // Both data workers use this one partition so newly discovered integration classes are covered.
    providers.gradleProperty("ciPostgresShard").orNull?.let { shard ->
        require(providers.gradleProperty("runIT").orNull == "true") { "PostgreSQL shards require -PrunIT=true" }
        useJUnitPlatform { includeTags("it") }
        require(shard == "data-client" || shard == "data-other") { "Unknown PostgreSQL data shard: $shard" }
        // Never prune a directory: data-other owns some files inside bindings.
        val client = "com/example/bot/data/client/"
        exclude { file ->
            if (file.isDirectory) return@exclude false
            val path = file.relativePath.pathString
            val maintenance =
                path.substringBeforeLast('/') == "${client}bindings" &&
                    file.name.startsWith("CommitMaintenance") &&
                    file.name.endsWith(".class")
            val clientClass =
                path.startsWith("${client}onboarding/") || (path.startsWith("${client}bindings/") && !maintenance)
            clientClass != (shard == "data-client")
        }
    }
    if (project.hasProperty("runIT")) {
        systemProperty("junit.jupiter.tags.include", "it")
    } else {
        systemProperty("junit.jupiter.tags.exclude", "it")
    }
    systemProperty("FLYWAY_LOCATIONS", "classpath:db/migration,classpath:db/migration/postgresql")
}
