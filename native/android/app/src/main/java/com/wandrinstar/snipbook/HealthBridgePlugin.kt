package com.wandrinstar.snipbook

import android.app.Activity
import android.content.Intent
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId

/**
 * Bridge between the Snipbook web app and Android Health Connect.
 * Writes finished workouts as strength-training sessions and reads heart rate
 * (for example from a Fitbit, via the Google Health app) for a time window.
 */
@CapacitorPlugin(name = "HealthBridge")
class HealthBridgePlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val permissions = setOf(
        HealthPermission.getWritePermission(ExerciseSessionRecord::class),
        HealthPermission.getReadPermission(HeartRateRecord::class),
    )

    private fun client(): HealthConnectClient? =
        if (HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE)
            HealthConnectClient.getOrCreate(context) else null

    @PluginMethod
    fun status(call: PluginCall) {
        val sdk = HealthConnectClient.getSdkStatus(context)
        val ret = JSObject()
        ret.put("available", sdk == HealthConnectClient.SDK_AVAILABLE)
        ret.put("needsUpdate", sdk == HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED)
        val c = client()
        if (c == null) {
            ret.put("connected", false)
            call.resolve(ret); return
        }
        scope.launch {
            try {
                val granted = c.permissionController.getGrantedPermissions()
                ret.put("connected", granted.containsAll(permissions))
                ret.put("canWrite", granted.contains(HealthPermission.getWritePermission(ExerciseSessionRecord::class)))
                ret.put("canReadHeartRate", granted.contains(HealthPermission.getReadPermission(HeartRateRecord::class)))
                call.resolve(ret)
            } catch (e: Exception) { call.reject(e.message ?: "Health Connect error") }
        }
    }

    @PluginMethod
    fun connect(call: PluginCall) {
        if (client() == null) { call.reject("Health Connect isn't available on this phone"); return }
        val contract = PermissionController.createRequestPermissionResultContract()
        val intent = contract.createIntent(context, permissions)
        startActivityForResult(call, intent, "onPermissionResult")
    }

    @ActivityCallback
    private fun onPermissionResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val contract = PermissionController.createRequestPermissionResultContract()
        val granted = contract.parseResult(result.resultCode, result.data)
        val ret = JSObject()
        ret.put("connected", granted.containsAll(permissions))
        ret.put("granted", JSArray(granted.toList()))
        call.resolve(ret)
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        try {
            val intent = Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS)
            activity.startActivity(intent)
            call.resolve()
        } catch (e: Exception) { call.reject("Couldn't open Health Connect") }
    }

    /** Writes (or updates, using the same id) one strength-training session. */
    @PluginMethod
    fun writeWorkout(call: PluginCall) {
        val c = client() ?: run { call.reject("Health Connect isn't available"); return }
        val start = call.getString("start")?.let { Instant.parse(it) } ?: run { call.reject("start is required"); return }
        val end = call.getString("end")?.let { Instant.parse(it) } ?: Instant.now()
        val id = call.getString("id") ?: "snipbook-${start.toEpochMilli()}"
        val version = call.getInt("version", 1)!!.toLong()
        val zone = ZoneId.systemDefault().rules
        scope.launch {
            try {
                val record = ExerciseSessionRecord(
                    startTime = start,
                    startZoneOffset = zone.getOffset(start),
                    endTime = if (end.isAfter(start)) end else start.plusSeconds(60),
                    endZoneOffset = zone.getOffset(end),
                    metadata = Metadata.activelyRecorded(
                        device = Device(type = Device.TYPE_PHONE),
                        clientRecordId = id,
                        clientRecordVersion = version,
                    ),
                    exerciseType = ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
                    title = call.getString("title"),
                    notes = call.getString("notes"),
                )
                c.insertRecords(listOf(record))
                call.resolve(JSObject().put("ok", true))
            } catch (e: Exception) { call.reject(e.message ?: "Couldn't save the workout") }
        }
    }

    /** Heart-rate summary (min, average, max, sample count) between two times. */
    @PluginMethod
    fun heartRate(call: PluginCall) {
        val c = client() ?: run { call.reject("Health Connect isn't available"); return }
        val start = call.getString("start")?.let { Instant.parse(it) } ?: run { call.reject("start is required"); return }
        val end = call.getString("end")?.let { Instant.parse(it) } ?: Instant.now()
        scope.launch {
            try {
                val bpm = mutableListOf<Long>()
                val sources = mutableSetOf<String>()
                var token: String? = null
                do {
                    val res = c.readRecords(
                        ReadRecordsRequest(
                            recordType = HeartRateRecord::class,
                            timeRangeFilter = TimeRangeFilter.between(start, end),
                            pageToken = token,
                        )
                    )
                    for (r in res.records) {
                        sources.add(r.metadata.dataOrigin.packageName)
                        for (s in r.samples) if (!s.time.isBefore(start) && !s.time.isAfter(end)) bpm.add(s.beatsPerMinute)
                    }
                    token = res.pageToken
                } while (token != null)
                val ret = JSObject()
                ret.put("count", bpm.size)
                if (bpm.isNotEmpty()) {
                    ret.put("min", bpm.min())
                    ret.put("max", bpm.max())
                    ret.put("avg", Math.round(bpm.average()))
                }
                ret.put("sources", JSArray(sources.toList()))
                call.resolve(ret)
            } catch (e: SecurityException) {
                call.reject("Heart rate permission not granted")
            } catch (e: Exception) { call.reject(e.message ?: "Couldn't read heart rate") }
        }
    }
}
