package com.example.trashtrasker

internal fun usableFix(ageNanos: Long, accuracyMeters: Float): Boolean =
    ageNanos in 0L..60_000_000_000L && accuracyMeters in 0f..50f
