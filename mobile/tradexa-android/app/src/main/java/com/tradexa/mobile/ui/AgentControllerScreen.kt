package com.tradexa.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.tradexa.mobile.domain.AgentConnectionDiagnostics
import com.tradexa.mobile.domain.AgentRemote
import com.tradexa.mobile.domain.AgentStatusText
import com.tradexa.mobile.domain.AndroidAgentVault
import com.tradexa.mobile.domain.HttpAgentTransport
import com.tradexa.mobile.fcm.FcmStatus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun AgentControllerScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val vault = remember { AndroidAgentVault(context) }
    var baseUrl by remember { mutableStateOf("") }
    var pairingCode by remember { mutableStateOf("") }
    var message by remember { mutableStateOf(FcmStatus.message()) }
    val remote = remember(baseUrl) { AgentRemote(baseUrl, HttpAgentTransport(), vault) }

    Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Agent controller", style = MaterialTheme.typography.headlineSmall)
        Text(AgentConnectionDiagnostics.state(baseUrl.isNotBlank(), null, null, null, vault.read() != null, false, true, false), color = TradexaMuted)
        Text(message, color = TradexaMuted)
        OutlinedTextField(value = baseUrl, onValueChange = { baseUrl = it }, label = { Text("Private controller URL") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(value = pairingCode, onValueChange = { pairingCode = it }, label = { Text("Pairing code") }, modifier = Modifier.fillMaxWidth())
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { scope.launch { message = runAgent { remote.pair(pairingCode.trim()) } } }) { Text("Pair") }
            Button(onClick = { scope.launch { message = AgentStatusText.from(runAgent { remote.status() }) } }) { Text("Status") }
            Button(onClick = { scope.launch { message = runAgent { remote.report() } } }) { Text("View report") }
            Button(onClick = { scope.launch { message = runAgent { remote.pause() } } }) { Text("Pause") }
            Button(onClick = { scope.launch { message = runAgent { remote.continueTask() } } }) { Text("Continue") }
        }
        Button(onClick = { scope.launch { message = runAgent { remote.revoke() } } }) { Text("Revoke this device") }
        Text("The pairing code stays on this PC. Continue asks for a one-time token and does not send a shell command.", color = TradexaMuted)
    }
}

private suspend fun runAgent(work: () -> String): String = withContext(Dispatchers.IO) {
    try {
        work()
    } catch (_: Exception) {
        "The controller could not be reached."
    }
}
