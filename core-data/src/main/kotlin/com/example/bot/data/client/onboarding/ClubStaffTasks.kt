package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.format.DateTimeParseException

internal class ClubStaffTasks(
    private val session: OnboardingSession,
    internal val club: Long,
) {
    internal val sql get() = session.sql
    internal val access =
        ClubTaskAuthority(session, club).also {
            if (it.assignments.isEmpty()) fail("not_found")
        }
    internal val now get() = session.now
    private val user get() = access.user
    private val photos by lazy { ClubTaskPhotos(this) }

    fun read(id: Long?): JsonObject =
        if (id == null) {
            val rows =
                sql.rows(
                    "SELECT * FROM club_staff_tasks WHERE club_id=? AND " +
                        "(author_id=? OR assignee_id=?) ORDER BY id DESC",
                    club,
                    user,
                    user,
                )
            buildJsonObject {
                put("timezone", session.calendarClub(club)["timezone"])
                put("mine", JsonArray(rows.filter { access.assignee(it) != null }.map(::summary)))
                put("issued", JsonArray(rows.filter(access::author).map(::summary)))
                put("recipients", access.recipients(access.assignments))
            }
        } else {
            val task = visible(id)
            val children = if (access.assignee(task) != null) children(id) else emptyList()
            buildJsonObject {
                put("task", summary(task))
                put("description", task["description"])
                put("timezone", session.calendarClub(club)["timezone"])
                put("isAuthor", access.author(task))
                put("isAssignee", access.assignee(task) != null)
                put("children", JsonArray(children.filter(access::author).map(::summary)))
                put("blockedByChildren", children.any { !it.terminal() })
                put("recipients", delegateOptions(task))
                put("events", events(id))
            }
        }

    private fun delegateOptions(task: DbRow): JsonArray {
        val issuer = access.assignee(task)
        return if (issuer != null && task["status"] == "IN_PROGRESS") {
            access.recipients(listOf(issuer), ancestors(task))
        } else {
            JsonArray(emptyList())
        }
    }

    private fun summary(task: DbRow): JsonObject =
        buildJsonObject {
            val id = task.long("id")
            val author = task.long("author_id")
            val assignee = task.long("assignee_id")
            put("id", id.toString())
            put("title", task["title"])
            put("status", task["status"])
            put("version", task["version"])
            put("author", access.name(author))
            put("assignee", access.name(assignee))
            put("authorAvailable", access.sources(author).any { it.source == task["author_source"] })
            put("assigneeAvailable", access.sources(assignee).any { it.source == task["assignee_source"] })
            put("acceptedAt", task["accepted_at"]?.let { task.instant("accepted_at").toString() })
            put("dueAt", task["due_at"]?.let { task.instant("due_at").toString() })
            put("overdue", !task.terminal() && task["due_at"] != null && task.instant("due_at") < now)
            put("returned", task["status"] == "IN_PROGRESS" && latestKind(id) == "RETURNED")
        }

    private fun latestKind(id: Long): String? =
        sql
            .row(
                "SELECT kind FROM club_staff_task_events WHERE club_id=? AND task_id=? ORDER BY version DESC LIMIT 1",
                club,
                id,
            )?.get("kind")

    private fun events(id: Long): JsonArray =
        JsonArray(
            sql
                .rows(
                    "SELECT * FROM club_staff_task_events WHERE club_id=? AND task_id=? ORDER BY version",
                    club,
                    id,
                ).map { event ->
                    buildJsonObject {
                        put("kind", event["kind"])
                        put("version", event["version"])
                        put("note", event["note"])
                        put("at", event.instant("created_at").toString())
                        if (event["kind"] != "PARENT_CANCELLED") {
                            put("actorName", access.name(event.long("actor_id")))
                        }
                        put("photos", photos.reportPhotos(id, event.long("version")))
                    }
                },
        )

    fun command(
        id: Long?,
        body: JsonObject,
        key: String,
    ): JsonObject {
        val hash = digest("command/$id/${canonical(body)}")
        return once(key, hash) {
            val action = body.string("action")
            when {
                id == null && action == "create" -> create(body, null)
                id != null && action == "delegate" -> create(body, visible(id))
                id != null -> change(visible(id), body)
                else -> fail("validation_error")
            }
        }
    }

    fun upload(
        id: Long,
        type: String,
        hash: String,
        source: java.nio.file.Path,
        key: String,
    ): JsonObject =
        once(key, digest("photo/$id/$type/$hash")) {
            val task = visible(id)
            requireInProgressAssignee(task)
            val photo = photos.add(task, source, type)
            receipt(id, task.long("version"), photo.toString())
        }

    fun uploadPrecondition(id: Long) {
        val task = visible(id)
        if (access.assignee(task) == null) fail("not_found")
    }

    fun photo(
        id: Long,
        image: String,
    ): ByteArray {
        visible(id)
        return photos.read(id, image)
    }

    private fun once(
        key: String,
        hash: String,
        run: () -> JsonObject,
    ): JsonObject {
        val keyHash = digest(key)
        val previous =
            sql.row(
                "SELECT task_id,request_hash,receipt FROM club_staff_task_commands " +
                    "WHERE club_id=? AND actor_id=? AND key_hash=?",
                club,
                user,
                keyHash,
            )
        if (previous != null) {
            visible(previous.long("task_id"))
            if (previous["request_hash"] != hash) fail("idempotency_conflict")
            return Json.parseToJsonElement(checkNotNull(previous["receipt"])) as JsonObject
        }
        photos.purge()
        val result = run()
        sql.update(
            "INSERT INTO club_staff_task_commands(club_id,task_id," +
                "actor_id,key_hash,request_hash,receipt) VALUES (?,?,?,?,?,?)",
            club,
            result.id("id"),
            user,
            keyHash,
            hash,
            result.toString(),
        )
        return result
    }

    private fun create(
        body: JsonObject,
        parent: DbRow?,
    ): JsonObject {
        body.only(listOf("action", "title", "description", "assignee", "role", "dueAt", "expectedVersion"))
        val choices =
            if (parent == null) {
                if ("expectedVersion" in body) fail("validation_error")
                access.assignments
            } else {
                session.version(parent, body)
                listOf(requireInProgressAssignee(parent))
            }
        val target = body.id("assignee")
        val role = body.string("role") ?: fail("validation_error")
        val recipient = access.sources(target).firstOrNull { it.role == role } ?: fail("not_found")
        val author = choices.firstOrNull { it.canAssign(recipient) } ?: fail("not_found")
        if (parent != null && target in ancestors(parent)) fail("invalid_transition")
        val id =
            sql.insert(
                "INSERT INTO club_staff_tasks(club_id,author_id,assignee_id," +
                    "author_source,assignee_source,parent_id,title,description," +
                    "due_at,created_at,status,version) VALUES (?,?,?,?,?,?,?,?,?,?,'PENDING',1)",
                club,
                user,
                target,
                author.source,
                recipient.source,
                parent?.long("id"),
                body.text("title", TASK_TITLE_LIMIT, required = true),
                body.text("description", TASK_TEXT_LIMIT, required = true),
                body.taskDueAt(),
                now,
            )
        audit(if (parent == null) "created" else "delegated", id, 1)
        sql.enqueueStaffNotice(club, StaffNoticeKind.TASK_ASSIGNED, id.toString(), "", now, recipient = target)
        return receipt(id, 1)
    }

    private fun change(
        task: DbRow,
        body: JsonObject,
    ): JsonObject {
        body.only(listOf("action", "expectedVersion", "note", "photos", "photo"))
        val id = task.long("id")
        session.version(task, body)
        return when (body.string("action")) {
            "accept" -> accept(task)
            "submit" -> submit(task, body)
            "complete" -> review(task, "COMPLETED", null)
            "return" -> review(task, "RETURNED", body.text("note", TASK_TEXT_LIMIT, required = true))
            "cancel" -> cancel(task)
            "discard_photo" -> {
                requireInProgressAssignee(task)
                photos.discard(id, body.string("photo") ?: fail("validation_error"))
                receipt(id, task.long("version"))
            }
            else -> fail("validation_error")
        }
    }

    private fun accept(task: DbRow): JsonObject {
        if (access.assignee(task) == null) fail("not_found")
        if (task["status"] != "PENDING") fail("invalid_transition")
        return advance(task, "IN_PROGRESS", "ACCEPTED")
    }

    private fun submit(
        task: DbRow,
        body: JsonObject,
    ): JsonObject {
        requireInProgressAssignee(task)
        val id = task.long("id")
        if (children(id).any { !it.terminal() }) fail("invalid_transition")
        val note = body.text("note", TASK_TEXT_LIMIT).takeIf(String::isNotEmpty)
        val chosen = photos.selection(task, body)
        val result = advance(task, "REVIEW", "SUBMITTED", note)
        photos.attach(id, chosen, result.id("version"))
        photos.dropDrafts(id)
        return result
    }

    private fun review(
        task: DbRow,
        kind: String,
        note: String?,
    ): JsonObject {
        if (!access.author(task)) fail("not_found")
        if (task["status"] != "REVIEW") fail("invalid_transition")
        val status = if (kind == "RETURNED") "IN_PROGRESS" else "COMPLETED"
        return advance(task, status, kind, note)
    }

    private fun cancel(task: DbRow): JsonObject {
        if (!access.author(task)) fail("not_found")
        if (task.terminal()) fail("invalid_transition")
        val receipt = advance(task, "CANCELLED", "CANCELLED")
        val work = ArrayDeque(children(task.long("id")))
        while (work.isNotEmpty()) {
            val child = work.removeFirst()
            if (!child.terminal()) {
                advance(child, "CANCELLED", "PARENT_CANCELLED")
                work.addAll(children(child.long("id")))
            }
        }
        return receipt
    }

    private fun advance(
        task: DbRow,
        status: String,
        kind: String,
        note: String? = null,
    ): JsonObject {
        val id = task.long("id")
        val version = task.long("version") + 1
        val at = now
        sql.update(
            "UPDATE club_staff_tasks SET status=?,version=?," +
                "accepted_at=COALESCE(accepted_at,?) WHERE club_id=? AND id=?",
            status,
            version,
            at.takeIf { kind == "ACCEPTED" },
            club,
            id,
        )
        sql.update(
            "INSERT INTO club_staff_task_events(club_id,task_id,version,actor_id,kind,note,created_at) " +
                "VALUES (?,?,?,?,?,?,?)",
            club,
            id,
            version,
            user,
            kind,
            note,
            at,
        )
        if (status == "CANCELLED") photos.dropDrafts(id)
        audit(kind.lowercase(), id, version)
        return receipt(id, version)
    }

    private fun audit(
        action: String,
        id: Long,
        version: Long,
    ) = session.audit(
        "club.staff_task.$action",
        access.client,
        id,
        version,
        buildJsonObject { put("clubId", club.toString()) },
    )

    private fun requireInProgressAssignee(task: DbRow): ClubTaskAssignment {
        val assignment = access.assignee(task) ?: fail("not_found")
        if (task["status"] != "IN_PROGRESS") fail("invalid_transition")
        return assignment
    }

    private fun visible(id: Long): DbRow =
        row(id).takeIf { access.author(it) || access.assignee(it) != null } ?: fail("not_found")

    private fun row(id: Long): DbRow =
        sql.row("SELECT * FROM club_staff_tasks WHERE club_id=? AND id=?", club, id) ?: fail("not_found")

    private fun children(id: Long): List<DbRow> =
        sql.rows("SELECT * FROM club_staff_tasks WHERE club_id=? AND parent_id=? ORDER BY id", club, id)

    private fun ancestors(task: DbRow): Set<Long> =
        generateSequence(task) { current -> current["parent_id"]?.toLong()?.let(::row) }
            .flatMap { sequenceOf(it.long("author_id"), it.long("assignee_id")) }
            .toSet()
}

private fun DbRow.terminal(): Boolean = this["status"] in setOf("COMPLETED", "CANCELLED")

private fun JsonObject.taskDueAt(): Instant? {
    if ("dueAt" !in this) return null
    val raw = string("dueAt") ?: fail("validation_error")
    return try {
        Instant.parse(raw).takeIf {
            it >= Instant.parse("2000-01-01T00:00:00Z") &&
                it < Instant.parse("2200-01-01T00:00:00Z")
        }
            ?: fail("validation_error")
    } catch (_: DateTimeParseException) {
        fail("validation_error")
    }
}

private fun receipt(
    id: Long,
    version: Long,
    photo: String? = null,
): JsonObject =
    buildJsonObject {
        put("id", id.toString())
        put("version", version.toString())
        photo?.let { put("photo", JsonPrimitive(it)) }
    }

private const val TASK_TITLE_LIMIT = 120
private const val TASK_TEXT_LIMIT = 2000
