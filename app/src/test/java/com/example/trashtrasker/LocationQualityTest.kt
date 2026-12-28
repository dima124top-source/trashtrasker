package com.example.trashtrasker

import org.junit.Assert.*
import org.junit.Test

class LocationQualityTest {
    @Test fun staleLocationRequestsOneFreshFixUntilRetry() {
        assertFalse(needsLocationRequest(30_000_000_000L, 5f, false))
        assertTrue(needsLocationRequest(30_000_000_001L, 5f, false))
        assertFalse(needsLocationRequest(31_000_000_000L, 5f, true))
        assertTrue(needsLocationRequest(31_000_000_000L, 5f, false))
        assertTrue(needsLocationRequest(null, null, false))
        assertTrue(needsLocationRequest(0, 51f, false))
    }

    @Test fun timeoutExplainsWhatToDo() {
        assertTrue(locationExplanation(null,null,0).contains("15 с"))
        assertTrue(locationExplanation(null,null,14999).contains("1 с"))
        assertTrue(locationExplanation(null,null,15000).contains("повторить поиск"))
        assertTrue(locationExplanation(31_000_000_000L,3f,15000).contains("обновить"))
        assertTrue(locationExplanation(0,87.1f,15000).contains("88 м"))
        assertTrue(locationExplanation(0,87.1f,15000).contains("50 м"))
    }

    @Test fun distanceLimitIncludesExactlyOneHundredMeters() {
        assertTrue(distanceExplanation(100f).contains("Вы рядом"))
        assertTrue(distanceExplanation(100.1f).contains("подойдите"))
    }

    @Test fun acceptsRecentAccurateFixes() {
        assertTrue(usableFix(0, 5f))
        assertTrue(usableFix(30_000_000_000L, 50f))
    }

    @Test fun rejectsExpiredFutureAndImpreciseFixes() {
        assertFalse(usableFix(30_000_000_001L, 5f))
        assertFalse(usableFix(-1, 5f))
        assertFalse(usableFix(0, 51f))
        assertFalse(usableFix(0, Float.NaN))
    }
}
