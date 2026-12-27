package com.example.trashtrasker

import org.junit.Assert.assertEquals
import org.junit.Test

class MapDisplayTest {
    @Test fun paletteMatchesFillBoundaries() {
        assertEquals(listOf("#657481","#007650","#007650","#F7D34D","#F7D34D",
            "#FC923C","#FC923C","#CA343B"), listOf(-1,0,49,50,74,75,99,100).map(::fillHex))
        assertEquals(80, percent(4,5))
        assertEquals(100, percent(Int.MAX_VALUE,Int.MAX_VALUE))
    }

    @Test fun timeIsReadableInRussian() {
        assertEquals("только что", relativeAge(1,60000))
        assertEquals("1 мин назад", relativeAge(0,60000))
        assertEquals("2 ч назад", relativeAge(0,7200000))
        assertEquals("1 дн. назад", relativeAge(0,86400000))
    }
}
