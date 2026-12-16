package live.airuncoach.airuncoach.utils

import live.airuncoach.airuncoach.utils.SegmentHeadsUp.Segment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SegmentHeadsUpTest {
    // Ravi's 9 Dec fartlek: 1.5 km warm-up, 6 × (1 min surge, 2 min recovery), 2 km cool-down.
    private val warmup = Segment("warmup", isWork = true, repNum = 1, totalReps = 1, durationSec = 0.0, distanceM = 1500.0)
    private fun rep(n: Int) = Segment("fartlek_work", true, n, 6, 60.0, 0.0)
    private fun rec(n: Int) = Segment("recovery", false, n, 6, 120.0, 0.0)
    private val cooldown = Segment("cooldown", true, 1, 1, 0.0, 2000.0)

    @Test fun warmupToFirstRep() {
        assertTrue(SegmentHeadsUp.isDue(warmup, rep(1), null, 80.0))
        assertFalse(SegmentHeadsUp.isDue(warmup, rep(1), null, 120.0))
        assertEquals(
            "Warm-up ends in under 100 metres. Then rep 1 of 6: 1 minute. Get ready to lift the effort: quick, light steps, tall posture.",
            SegmentHeadsUp.message(warmup, rep(1), isWalk = false),
        )
    }

    @Test fun recoveryToNextRep() {
        assertTrue(SegmentHeadsUp.isDue(rec(2), rep(3), 16.0, null))
        assertFalse(SegmentHeadsUp.isDue(rec(2), rep(3), 25.0, null))
        assertEquals("Recovery ends in about 15 seconds. Then rep 3 of 6: 1 minute. Get ready to lift the effort.",
            SegmentHeadsUp.message(rec(2), rep(3), false))
        assertEquals("Recovery ends in about 15 seconds. Then rep 6 of 6: 1 minute. Last one. Get ready to lift the effort.",
            SegmentHeadsUp.message(rec(5), rep(6), false))
    }

    @Test fun noWarningBeforeRecovery() {
        assertFalse(SegmentHeadsUp.isDue(rep(2), rec(2), 16.0, null))
    }

    @Test fun lastRepToCooldown() {
        assertTrue(SegmentHeadsUp.isDue(rep(6), cooldown, 15.0, null))
        assertEquals("Last rep ends in about 15 seconds. Then your cool-down. Ease down to an easy jog and let your breathing settle.",
            SegmentHeadsUp.message(rep(6), cooldown, false))
    }

    @Test fun tooShortOrHeartRateOrEnd() {
        val short = Segment("strides", true, 1, 4, 20.0, 0.0)
        assertFalse(SegmentHeadsUp.isDue(short, rep(1), 16.0, null))
        assertFalse(SegmentHeadsUp.isDue(rec(1).copy(isHr = true), rep(2), 16.0, null))
        assertFalse(SegmentHeadsUp.isDue(cooldown, null, null, 80.0))
    }

    @Test fun steadyBlockAndWalkRun() {
        val tempo = Segment("tempo_block", true, 1, 1, 1200.0, 0.0)
        assertEquals("Warm-up ends in under 100 metres. Then tempo block: 20 minutes. Build into it smoothly rather than sprinting the start.",
            SegmentHeadsUp.message(warmup, tempo, false))
        val jog = Segment("run_interval", true, 2, 6, 120.0, 0.0)
        val walk = Segment("walk_recovery", false, 1, 6, 90.0, 0.0)
        assertEquals("Recovery ends in about 15 seconds. Then rep 2 of 6: 2 minutes. Get ready to jog, nice and relaxed.",
            SegmentHeadsUp.message(walk, jog, false))
    }

    @Test fun measures() {
        assertEquals("90 seconds", SegmentHeadsUp.measure(Segment("x", true, 1, 1, 90.0, 0.0)))
        assertEquals("2 minutes 30 seconds", SegmentHeadsUp.measure(Segment("x", true, 1, 1, 150.0, 0.0)))
        assertEquals("400 metres", SegmentHeadsUp.measure(Segment("x", true, 1, 1, 0.0, 400.0)))
        assertEquals("1.5 kilometres", SegmentHeadsUp.measure(Segment("x", true, 1, 1, 0.0, 1500.0)))
        assertEquals("2 kilometres", SegmentHeadsUp.measure(Segment("x", true, 1, 1, 0.0, 2000.0)))
    }
}
