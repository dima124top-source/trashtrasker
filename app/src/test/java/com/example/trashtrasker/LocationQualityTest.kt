package com.example.trashtrasker

import org.junit.Assert.*
import org.junit.Test

class LocationQualityTest {
    @Test fun acceptsRecentAccurateFixes() {
        assertTrue(usableFix(0, 5f))
        assertTrue(usableFix(60_000_000_000L, 50f))
    }

    @Test fun rejectsExpiredFutureAndImpreciseFixes() {
        assertFalse(usableFix(60_000_000_001L, 5f))
        assertFalse(usableFix(-1, 5f))
        assertFalse(usableFix(0, 51f))
        assertFalse(usableFix(0, Float.NaN))
    }
}
