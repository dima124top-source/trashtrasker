package com.example.trashtrasker

internal const val LOCATION_WAIT_MS = 15_000L
private const val MAX_AGE_NS = 30_000_000_000L

internal fun usableFix(ageNanos: Long, accuracyMeters: Float): Boolean =
    ageNanos in 0L..MAX_AGE_NS && accuracyMeters in 0f..50f

// Keep one request per attempt. On timeout the user can explicitly retry.
internal fun needsLocationRequest(ageNanos: Long?, accuracy: Float?, attempted: Boolean) =
    !attempted && (ageNanos == null || accuracy == null || !usableFix(ageNanos, accuracy))

internal fun locationExplanation(ageNanos: Long?, accuracy: Float?, elapsedMs: Long): String {
    val old = ageNanos != null && ageNanos !in 0L..MAX_AGE_NS
    val poor = !old && accuracy != null && accuracy.isFinite() && accuracy > 50f
    val error = when {
        poor -> "Погрешность около ${kotlin.math.ceil(accuracy!!).toInt()} м. Для отметки нужно не больше 50 м."
        old -> "Телефон не смог обновить местоположение."
        else -> "Не удалось определить, где вы находитесь."
    }
    if (elapsedMs >= LOCATION_WAIT_MS)
        return "$error\nПопробуйте выйти на открытое место и повторить поиск."
    val left = (LOCATION_WAIT_MS - elapsedMs + 999) / 1000
    val progress = when {
        poor -> "Уточняем местоположение. Сейчас погрешность около ${kotlin.math.ceil(accuracy!!).toInt()} м."
        old -> "Обновляем ваше местоположение."
        else -> "Проверяем, находитесь ли вы рядом с площадкой."
    }
    return "$progress Осталось до $left с."
}

internal fun distanceExplanation(meters: Float): String {
    if (meters <= 100f) return "Вы рядом · До площадки ${meters.toInt()} м"
    val distance = if (meters >= 1000f) "${(meters/1000).toInt()} км" else "${kotlin.math.ceil(meters).toInt()} м"
    return "До площадки $distance. Для отметки подойдите на 100 м или ближе."
}
