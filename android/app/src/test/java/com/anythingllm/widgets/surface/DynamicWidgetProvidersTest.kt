package com.anythingllm.widgets.surface

import com.anythingllm.widgets.WidgetSize
import org.junit.Assert.assertEquals
import org.junit.Test

class DynamicWidgetProvidersTest {

    @Test
    fun eachSizePinsThroughItsOwnReceiver() {
        val receivers = WidgetSize.entries.map { DynamicWidgetProviders.receiverFor(it) }
        assertEquals(WidgetSize.entries.size, receivers.toSet().size)
    }

    @Test
    fun mediumKeepsTheReceiverExistingCopiesAreBoundTo() {
        assertEquals(DynamicWidgetReceiver::class.java, DynamicWidgetProviders.receiverFor(WidgetSize.MEDIUM))
    }
}
