package com.example.trashtrasker

import com.example.trashtrasker.api.ReportRequest
import com.example.trashtrasker.models.MapPoint
import com.google.gson.Gson
import org.junit.Assert.*
import org.junit.Test

class SiteStateTest {
    private val gson = Gson()
    private fun point(json: String) = gson.fromJson(json, MapPoint::class.java)

    @Test fun unknownAndZeroAreDifferent() {
        assertNull(point("""{"full_count":null,"fuel_count":null}""").fullCount)
        assertEquals(0, point("""{"full_count":0,"cycle_id":1}""").fullCount)
        assertEquals(3, point("""{"fuel_count":3}""").fullCount)
    }

    @Test fun firstReportCarriesCycleAndUnknownState() {
        val body = gson.toJsonTree(ReportRequest(1, 0, 58.0, 97.0, null, 2)).asJsonObject
        assertTrue(body["previous_unknown"].asBoolean)
        assertEquals(2, body["cycle_id"].asInt)
        assertEquals(0, body["full_count"].asInt)
    }

    @Test fun offlineUsesServerExpiryInsteadOfThirtyMinutes() {
        val site = point("""{"full_count":4,"confidence":"pending","updatedAt":1000,"freshnessPercent":100,"validUntil":43201000}""")
        assertEquals(4, site.offlineAt(1801000).fullCount)
        assertNull(site.offlineAt(1801000).freshnessPercent)
        assertEquals(4, site.offlineAt(43200999).fullCount)
        val expired = site.offlineAt(43201000)
        assertNull(expired.fullCount)
        assertEquals("stale", expired.confidence)
    }
}
