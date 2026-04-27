# Native NotificationListenerService

Expo's managed workflow **cannot** directly access all Android notifications (only notifications sent to the app itself via FCM). To capture notifications from LinkedIn, Naukri, and other job apps, you need a native `NotificationListenerService`.

## When to use this

Use this when you run `expo run:android` (bare workflow) or build with EAS. It won't work in Expo Go.

## Step 1: Eject to bare workflow

```bash
cd android
npx expo eject
```

## Step 2: Add the Kotlin service

Create `android/app/src/main/java/com/autoapply/ai/JobNotificationListenerService.kt`:

```kotlin
package com.autoapply.ai

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.content.Intent
import android.util.Log

class JobNotificationListenerService : NotificationListenerService() {

    private val jobPackages = mapOf(
        "com.linkedin.android"    to "linkedin",
        "com.naukri.jobs"         to "naukri",
        "com.instahire.app"       to "instahire",
        "com.indeed.jobsearch"    to "indeed",
        "com.glassdoor.android"   to "glassdoor",
        "com.cutshort.app"        to "cutshort",
        "com.wellfound.app"       to "wellfound"
    )

    private val jobKeywords = listOf(
        "job", "hiring", "opening", "opportunity", "engineer",
        "developer", "position", "vacancy", "apply", "career", "recruiter"
    )

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val packageName = sbn.packageName
        val extras = sbn.notification.extras
        val title = extras.getString("android.title") ?: ""
        val text = extras.getCharSequence("android.text")?.toString() ?: ""

        val isJobApp = jobPackages.containsKey(packageName)
        val hasJobKeyword = jobKeywords.any { kw ->
            (title + " " + text).lowercase().contains(kw)
        }

        if (!isJobApp && !hasJobKeyword) return

        val platform = jobPackages[packageName] ?: "other"

        Log.d("AutoApplyAI", "Job notification captured from $packageName: $title")

        // Broadcast to React Native so the JS layer can handle it
        val intent = Intent("com.autoapply.JOB_NOTIFICATION").apply {
            putExtra("platform", platform)
            putExtra("title", title)
            putExtra("text", text)
            putExtra("packageName", packageName)
            putExtra("timestamp", System.currentTimeMillis())
        }
        sendBroadcast(intent)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification) {
        // Not needed
    }
}
```

## Step 3: Register in AndroidManifest.xml

In `android/app/src/main/AndroidManifest.xml`, add inside `<application>`:

```xml
<service
    android:name=".JobNotificationListenerService"
    android:label="AutoApply AI Notification Listener"
    android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
    android:exported="true">
    <intent-filter>
        <action android:name="android.service.notification.NotificationListenerService" />
    </intent-filter>
</service>
```

## Step 4: Create a React Native Bridge Module

Create `android/app/src/main/java/com/autoapply/ai/NotificationBridgeModule.kt`:

```kotlin
package com.autoapply.ai

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule

class NotificationBridgeModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName() = "NotificationBridge"

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != "com.autoapply.JOB_NOTIFICATION") return

            val map = Arguments.createMap().apply {
                putString("platform", intent.getStringExtra("platform"))
                putString("title", intent.getStringExtra("title"))
                putString("text", intent.getStringExtra("text"))
                putString("packageName", intent.getStringExtra("packageName"))
                putDouble("timestamp", intent.getLongExtra("timestamp", 0L).toDouble())
            }

            reactApplicationContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("jobNotificationReceived", map)
        }
    }

    @ReactMethod
    fun startListening() {
        val filter = IntentFilter("com.autoapply.JOB_NOTIFICATION")
        reactApplicationContext.registerReceiver(receiver, filter)
    }

    @ReactMethod
    fun stopListening() {
        try { reactApplicationContext.unregisterReceiver(receiver) } catch (_: Exception) {}
    }
}
```

## Step 5: Use in React Native

In `src/services/NotificationListener.ts`, add:

```typescript
import { NativeEventEmitter, NativeModules } from 'react-native';

const { NotificationBridge } = NativeModules;
const emitter = new NativeEventEmitter(NotificationBridge);

export function startNativeNotificationListener(backendUrl: string) {
  NotificationBridge?.startListening?.();

  return emitter.addListener('jobNotificationReceived', async (data) => {
    const { platform, title, text, packageName, timestamp } = data;
    try {
      await axios.post(`${backendUrl}/notify/job`, {
        platform, title, text, packageName, timestamp,
        url: extractJobUrl(text),
      });
    } catch (err) {
      console.error('Failed to forward notification:', err);
    }
  });
}
```

## Step 6: Grant permission on device

After installing the app:
1. Go to **Settings → Notifications → Notification access**
2. Enable **AutoApply AI**

The service will then capture all job-related notifications and forward them to the backend for processing.
