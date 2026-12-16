package com.anythingllm.widgets.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Upsert

/** Count of home screen copies per widget, for building records in bulk. */
data class WidgetInstanceCount(
    @androidx.room.ColumnInfo(name = "widget_id") val widgetId: String,
    val count: Int,
)

@Dao
interface WidgetDao {
    // widgets

    @Query("SELECT * FROM widgets ORDER BY updated_at DESC")
    suspend fun getAll(): List<WidgetEntity>

    @Query("SELECT * FROM widgets WHERE id = :id")
    suspend fun get(id: String): WidgetEntity?

    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(widget: WidgetEntity)

    @Upsert
    suspend fun upsert(widget: WidgetEntity)

    @Query("DELETE FROM widgets WHERE id = :id")
    suspend fun delete(id: String)

    @Query("UPDATE widgets SET state_json = :stateJson, updated_at = :now WHERE id = :id")
    suspend fun setState(id: String, stateJson: String, now: Long)

    @Query("UPDATE widgets SET data_json = :dataJson, last_refreshed_at = :now WHERE id = :id")
    suspend fun setData(id: String, dataJson: String, now: Long)

    @Query("UPDATE widgets SET last_error = :error WHERE id = :id")
    suspend fun setLastError(id: String, error: String?)

    @Query("UPDATE widgets SET updated_at = :now WHERE id = :id")
    suspend fun touch(id: String, now: Long)

    // hosts

    @Query("SELECT * FROM widget_hosts WHERE widget_id = :widgetId ORDER BY host")
    suspend fun hosts(widgetId: String): List<WidgetHostEntity>

    @Query("SELECT * FROM widget_hosts")
    suspend fun allHosts(): List<WidgetHostEntity>

    @Upsert
    suspend fun upsertHost(host: WidgetHostEntity)

    @Query("DELETE FROM widget_hosts WHERE widget_id = :widgetId AND host = :host")
    suspend fun deleteHost(widgetId: String, host: String)

    @Query("UPDATE widget_hosts SET approved = :approved WHERE widget_id = :widgetId AND host = :host")
    suspend fun setHostApproved(widgetId: String, host: String, approved: Boolean): Int

    // secrets

    @Query("SELECT * FROM widget_secrets WHERE widget_id = :widgetId ORDER BY name")
    suspend fun secrets(widgetId: String): List<WidgetSecretEntity>

    @Query("SELECT * FROM widget_secrets")
    suspend fun allSecrets(): List<WidgetSecretEntity>

    @Upsert
    suspend fun upsertSecret(secret: WidgetSecretEntity)

    @Query("DELETE FROM widget_secrets WHERE widget_id = :widgetId AND name = :name")
    suspend fun deleteSecret(widgetId: String, name: String)

    @Query("UPDATE widget_secrets SET ciphertext = :ciphertext, iv = :iv WHERE widget_id = :widgetId AND name = :name")
    suspend fun setSecretValue(widgetId: String, name: String, ciphertext: ByteArray?, iv: ByteArray?): Int

    // instances

    @Query("SELECT * FROM widget_instances WHERE widget_id = :widgetId ORDER BY pinned_at")
    suspend fun instances(widgetId: String): List<WidgetInstanceEntity>

    @Query("SELECT * FROM widget_instances WHERE app_widget_id = :appWidgetId")
    suspend fun instance(appWidgetId: Int): WidgetInstanceEntity?

    @Query("SELECT * FROM widget_instances ORDER BY pinned_at")
    suspend fun allInstances(): List<WidgetInstanceEntity>

    @Query("SELECT COUNT(*) FROM widget_instances WHERE widget_id = :widgetId")
    suspend fun instanceCount(widgetId: String): Int

    @Query("SELECT widget_id, COUNT(*) AS count FROM widget_instances WHERE widget_id IS NOT NULL GROUP BY widget_id")
    suspend fun instanceCounts(): List<WidgetInstanceCount>

    @Upsert
    suspend fun upsertInstance(instance: WidgetInstanceEntity)

    @Query("UPDATE widget_instances SET tree_json = :treeJson WHERE app_widget_id = :appWidgetId")
    suspend fun setInstanceTree(appWidgetId: Int, treeJson: String?)

    @Query("UPDATE widget_instances SET width_dp = :widthDp, height_dp = :heightDp WHERE app_widget_id = :appWidgetId")
    suspend fun setInstanceSize(appWidgetId: Int, widthDp: Int, heightDp: Int): Int

    @Query("DELETE FROM widget_instances WHERE app_widget_id IN (:appWidgetIds)")
    suspend fun deleteInstances(appWidgetIds: List<Int>)

    // multi-table writes

    @Transaction
    suspend fun insertWidget(widget: WidgetEntity, hosts: List<WidgetHostEntity>, secrets: List<WidgetSecretEntity>) {
        insert(widget)
        hosts.forEach { upsertHost(it) }
        secrets.forEach { upsertSecret(it) }
    }

    /**
     * Writes [widget] and, when given, replaces its host and secret lists. Rows not in the new
     * lists are deleted; rows passed in are written as-is (callers carry approval and stored
     * values over).
     */
    @Transaction
    suspend fun replaceWidget(widget: WidgetEntity, hosts: List<WidgetHostEntity>?, secrets: List<WidgetSecretEntity>?) {
        upsert(widget)
        if (secrets != null) {
            val keep = secrets.map { it.name }.toSet()
            secrets(widget.id).filter { it.name !in keep }.forEach { deleteSecret(widget.id, it.name) }
        }
        if (hosts != null) {
            val keep = hosts.map { it.host }.toSet()
            hosts(widget.id).filter { it.host !in keep }.forEach { deleteHost(widget.id, it.host) }
            hosts.forEach { upsertHost(it) }
        }
        secrets?.forEach { upsertSecret(it) }
    }
}
