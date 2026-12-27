package com.example.trashtrasker

import com.example.trashtrasker.models.MapPoint
import com.example.trashtrasker.viewmodel.PendingReads
import com.example.trashtrasker.viewmodel.Snapshot
import com.example.trashtrasker.viewmodel.mergeSite
import com.google.gson.Gson
import org.junit.Assert.*
import org.junit.Test

class MapSyncTest {
    private val first = MapPoint(id=1, totalCapacity=5, fuelCount=4, lat=58.0, lng=97.0, revision=3)
    private val second = first.copy(id=2)

    @Test fun changeOnlyTargetAndIgnoreOlderRevision() {
        val initial = listOf(first,second)
        val changed = first.copy(revision=4,fuelCount=2)
        val next = mergeSite(initial,changed)
        assertEquals(listOf(changed,second),next)
        assertSame(next,mergeSite(next,first))
        val expired = changed.copy(fuelCount=null,confidence="stale")
        assertEquals(listOf(expired,second),mergeSite(next,expired))
        assertEquals(initial,mergeSite(listOf(first),second))
    }

    @Test fun concurrentUpdatesAreQueuedAndReconnectRequestsFullRead() {
        val queue = PendingReads()
        queue.add(1)
        queue.add(1)
        assertEquals(1,queue.take())
        assertFalse(queue.hasNext())
        queue.add(2)
        queue.add(1)
        assertEquals(2,queue.take())
        assertEquals(1,queue.take())
        queue.add(2)
        queue.add(null)
        queue.add(3)
        assertNull(queue.take())
        assertFalse(queue.hasNext())
    }

    @Test fun snapshotSurvivesRestartAndExpiresWithoutNetwork() {
        val gson=Gson()
        val snapshot=Snapshot("test",100,listOf(first.copy(validUntil=200),second.copy(fuelCount=null)))
        val saved=gson.toJson(snapshot)
        val restored=gson.fromJson(saved,Snapshot::class.java)
        assertEquals(snapshot,restored)
        assertEquals(4,restored.points.first().offlineAt(199).fuelCount)
        assertNull(restored.points.first().offlineAt(200).fuelCount)
    }
}
