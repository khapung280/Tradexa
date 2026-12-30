package com.tradexa.mobile

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import org.junit.Rule
import org.junit.Test

class SetupScreenTest {
    @get:Rule
    val rule = createAndroidComposeRule<MainActivity>()

    @Test
    fun showsSetupOrEmptyStateWithoutInventedOperations() {
        rule.onNodeWithText("No dashboard URL is saved. Open Settings and test a connection.").assertIsDisplayed()
    }
}
