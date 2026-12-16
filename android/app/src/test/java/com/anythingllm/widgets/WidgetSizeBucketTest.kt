package com.anythingllm.widgets

import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetSizeBucketTest {
    private fun bucket(w: Int, h: Int) = WidgetSize.bucketFor(w, h)

    @Test
    fun nominalSizesMapToTheirOwnBucket() {
        WidgetSize.values().forEach { size -> assertEquals(size, bucket(size.widthDp, size.heightDp)) }
    }

    @Test
    fun samsungGridSizes() {
        // Reported by One UI on a Galaxy S25: its cells are taller and wider than a Pixel's.
        assertEquals(WidgetSize.SMALL, bucket(195, 208))
        assertEquals(WidgetSize.MEDIUM, bucket(401, 208))
        assertEquals(WidgetSize.MEDIUM, bucket(334, 173))
        assertEquals(WidgetSize.LARGE, bucket(401, 430))
    }

    @Test
    fun pixelGridSizes() {
        assertEquals(WidgetSize.SMALL, bucket(180, 190))
        assertEquals(WidgetSize.MEDIUM, bucket(370, 190))
        assertEquals(WidgetSize.LARGE, bucket(370, 400))
    }

    @Test
    fun threeColumnsWideAndShortIsMedium() {
        assertEquals(WidgetSize.MEDIUM, bucket(298, 208))
    }
}
