#!/usr/bin/env bash
set -euo pipefail

max_attempts="${RETRY_MAX_ATTEMPTS:-3}"
delay_seconds="${RETRY_DELAY_SECONDS:-10}"

if [[ ${1:-} != --maven-429 ]]; then
  echo "Usage: scripts/retry-command.sh --maven-429 GRADLE_INVOCATION" >&2
  exit 2
fi
shift

case "$max_attempts" in
  1|2|3) ;;
  *) echo "The Maven retry allows one to three attempts." >&2; exit 2 ;;
esac
case "$delay_seconds" in
  0|[1-9]|[1-5][0-9]|60) ;;
  *) echo "RETRY_DELAY_SECONDS must be 0 to 60." >&2; exit 2 ;;
esac

# Gradle reports resolution failures as an indented tree. Every terminal cause
# must be a Central 429. A second failure, task execution or unfamiliar format
# keeps the original failure, including on mixed verification/transport errors.
classify_configuration_rate_limits() {
  awk '
    /^> Task / { invalid = 1 }
    /Dependency verification failed/ { invalid = 1 }
    /^FAILURE:/ { if ($0 != "FAILURE: Build failed with an exception.") invalid = 1; failures++ }
    /^\* What went wrong:$/ { sections++; in_reason = 1; next }
    /^\* Try:$/ { if (in_reason) closed++; in_reason = 0; next }
    /^$/ { next }
    closed && /^BUILD FAILED in [0-9]/ { completed++; next }
    closed && (/^> (Run with |Get more help at )/ || /^Configuration cache entry (stored|discarded)\.$/) { next }
    closed { invalid = 1; next }
    !in_reason { next }
    /^A problem occurred configuring (root )?project .*\.$/ { roots++; next }
    /^ +Required by:$/ || /^ +(buildscript of )?(root project|project) [^>]/ { next }
    /^ *> / {
      depth = index($0, ">")
      if (previous && depth <= previous && !terminal) invalid = 1
      previous = depth
      sub(/^ *> /, "")
      terminal = /^Could not (GET|HEAD) \047https:\/\/repo\.maven\.apache\.org\/maven2\/[^\047]+\047\. Received status code 429 from server: Too Many Requests$/
      if (terminal) {
        rate_limits++
        split($0, url, /\047/)
        if (jar && url[2] != jar) invalid = 1
        jar = ""
        if (url[2] ~ /^https:\/\/repo\.maven\.apache\.org\/maven2\/org\/jetbrains\/kotlin\/[a-zA-Z0-9_-]+\/2\.2\.20\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/) kotlin++
      }
      # A partial cache can resolve the POM but still need the JAR. Require
      # the exact Kotlin module, version and matching terminal Central URL.
      else if (/^Could not download [a-zA-Z0-9_.-]+\.jar \(org\.jetbrains\.kotlin:[a-zA-Z0-9_-]+:2\.2\.20\)$/) {
        split($5, coordinate, ":")
        filename = $4
        sub(/-gradle[0-9]+\.jar$/, ".jar", filename)
        if (jar || filename != coordinate[2] "-2.2.20.jar") invalid = 1
        jar = "https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/" coordinate[2] "/2.2.20/" $4
      }
      else if (/^There (is|are) [1-9][0-9]* more failure(s)? with (an )?identical cause(s)?\.$/ && rate_limits) terminal = 1
      else if (!/^Could not (resolve |get resource |parse POM )/) invalid = 1
      next
    }
    { invalid = 1 }
    END {
      if (!(failures == 1 && sections == 1 && roots == 1 && closed == 1 && completed == 1 && rate_limits && terminal && !jar && !invalid)) exit 1
      print (kotlin == rate_limits ? "kotlin" : "central")
    }
  ' "$1"
}

matches_gradle_invocation() {
  local argument
  local -a expected
  if [[ ${2:-} == help ]]; then
    expected=(./gradlew help --dependency-verification=strict --no-configuration-cache --no-build-cache --console=plain)
  elif [[ ${2:-} == verifyResolvedProductionDependencyGraph ]]; then
    expected=(./gradlew verifyResolvedProductionDependencyGraph --dependency-verification=strict --no-configuration-cache --console=plain)
  elif [[ ${2:-} == :app-bot:installDist ]]; then
    expected=(./gradlew :app-bot:installDist verifyResolvedProductionDependencyGraph --dependency-verification=strict --no-configuration-cache --console=plain)
  elif [[ ${2:-} == prepareDetektSarif ]]; then
    expected=(./gradlew prepareDetektSarif --dependency-verification=strict --no-configuration-cache --console=plain)
  elif [[ ${2:-} == staticCheck ]]; then
    expected=(./gradlew staticCheck build --dependency-verification=strict --no-configuration-cache --console=plain)
  elif [[ ${2:-} == dependencyUpdates ]]; then
    expected=(./gradlew dependencyUpdates --no-parallel --dependency-verification=strict --no-configuration-cache --console=plain)
  else
    expected=(./gradlew --no-daemon :app-bot:installDist -x test --dependency-verification=strict --no-configuration-cache --console=plain)
  fi
  [[ $# -eq ${#expected[@]} ]] || return 1
  for argument in "${expected[@]}"; do
    [[ $1 == "$argument" ]] || return 1
    shift
  done
}

if ! matches_gradle_invocation "$@"; then
  echo "Unsupported Gradle invocation for --maven-429." >&2
  exit 2
fi
log=$(mktemp)
trap 'rm -f "$log"' EXIT
mirror=0
kotlin_only=1
for ((attempt=1; attempt<=max_attempts; attempt++)); do
  if CLB_KOTLIN_MIRROR="$mirror" "$@" 2>&1 | tee "$log"; then
    # Only opted-in CI steps have dependent Gradle invocations in the same job.
    # Never persist repository selection in a Gradle cache or Docker layer.
    if [[ ${CLB_MAVEN_HANDOFF:-} == job ]]; then
      printf 'CLB_KOTLIN_MIRROR=%s\n' "$mirror" >> "${GITHUB_ENV:?missing job environment file}"
    fi
    exit 0
  else
    statuses=("${PIPESTATUS[@]}")
    if [ "${statuses[1]}" -ne 0 ]; then exit "${statuses[1]}"; fi
    status="${statuses[0]}"
  fi
  if [ "$attempt" -eq "$max_attempts" ] || ! kind="$(classify_configuration_rate_limits "$log")"; then
    exit "$status"
  fi
  if [[ $kind != kotlin ]]; then kotlin_only=0; fi
  if [[ $attempt == 2 && $kotlin_only == 1 ]]; then
    mirror=1
    echo "Two Kotlin 2.2.20 configuration rate limits; preferring the existing mirror on the final attempt."
  fi
  echo "Maven Central rate limited Gradle configuration; retrying after $((delay_seconds * attempt))s." >&2
  sleep "$((delay_seconds * attempt))"
done
