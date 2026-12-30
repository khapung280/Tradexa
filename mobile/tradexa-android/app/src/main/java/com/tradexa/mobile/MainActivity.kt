package com.tradexa.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.tradexa.mobile.ui.TradexaRoot
import com.tradexa.mobile.ui.TradexaViewModel
import com.tradexa.mobile.ui.tradexaColors

class MainActivity : ComponentActivity() {
    private val model by viewModels<TradexaViewModel> {
        val graph = (application as TradexaApp).graph
        TradexaViewModel.factory(graph.repository, graph.credentials, graph.reminders::apply, graph.updates)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        model.showOpenedAlert(intent.getStringExtra(com.tradexa.mobile.fcm.NotificationPresenter.ALERT_EXTRA))
        setContent {
            MaterialTheme(colorScheme = tradexaColors()) {
                Surface(color = MaterialTheme.colorScheme.background) {
                    TradexaRoot(model)
                }
            }
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        model.showOpenedAlert(intent.getStringExtra(com.tradexa.mobile.fcm.NotificationPresenter.ALERT_EXTRA))
    }
}
