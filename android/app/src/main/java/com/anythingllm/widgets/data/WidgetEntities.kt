package com.anythingllm.widgets.data

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

/** One widget: its live script, saved state and the last data its load() fetched. */
@Entity(tableName = "widgets")
data class WidgetEntity(
    @PrimaryKey val id: String,
    val name: String,
    val description: String?,
    val code: String,
    @ColumnInfo(name = "draft_code") val draftCode: String?,
    @ColumnInfo(name = "state_json") val stateJson: String,
    /** JSON object of load() results keyed by request id, or null before the first refresh. */
    @ColumnInfo(name = "data_json") val dataJson: String?,
    @ColumnInfo(name = "refresh_interval_mins") val refreshIntervalMins: Int,
    /** 'small' | 'medium' | 'large' */
    @ColumnInfo(name = "default_size") val defaultSize: String,
    @ColumnInfo(name = "thread_slug") val threadSlug: String,
    @ColumnInfo(name = "last_error") val lastError: String?,
    @ColumnInfo(name = "last_refreshed_at") val lastRefreshedAt: Long?,
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
)

@Entity(
    tableName = "widget_hosts",
    primaryKeys = ["widget_id", "host"],
    foreignKeys = [
        ForeignKey(
            entity = WidgetEntity::class,
            parentColumns = ["id"],
            childColumns = ["widget_id"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
)
data class WidgetHostEntity(
    @ColumnInfo(name = "widget_id") val widgetId: String,
    val host: String,
    val approved: Boolean,
)

/** A declared secret. [ciphertext] and [iv] are null until the user types a value. */
@Entity(
    tableName = "widget_secrets",
    primaryKeys = ["widget_id", "name"],
    foreignKeys = [
        ForeignKey(
            entity = WidgetEntity::class,
            parentColumns = ["id"],
            childColumns = ["widget_id"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
)
data class WidgetSecretEntity(
    @ColumnInfo(name = "widget_id") val widgetId: String,
    val name: String,
    val label: String,
    val host: String,
    val ciphertext: ByteArray?,
    val iv: ByteArray?,
) {
    val isSet: Boolean get() = ciphertext != null && iv != null

    // ByteArray fields compare by identity in a data class; compare contents instead.
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is WidgetSecretEntity) return false
        return widgetId == other.widgetId && name == other.name && label == other.label &&
            host == other.host && ciphertext.contentEquals(other.ciphertext) && iv.contentEquals(other.iv)
    }

    override fun hashCode(): Int {
        var result = widgetId.hashCode()
        result = 31 * result + name.hashCode()
        result = 31 * result + label.hashCode()
        result = 31 * result + host.hashCode()
        result = 31 * result + (ciphertext?.contentHashCode() ?: 0)
        result = 31 * result + (iv?.contentHashCode() ?: 0)
        return result
    }
}

/**
 * One copy of a widget on the home screen. [widgetId] becomes null when the widget is deleted so
 * the copy can show a "removed" card instead of vanishing.
 */
@Entity(
    tableName = "widget_instances",
    foreignKeys = [
        ForeignKey(
            entity = WidgetEntity::class,
            parentColumns = ["id"],
            childColumns = ["widget_id"],
            onDelete = ForeignKey.SET_NULL,
        ),
    ],
    indices = [Index("widget_id")],
)
data class WidgetInstanceEntity(
    @PrimaryKey @ColumnInfo(name = "app_widget_id") val appWidgetId: Int,
    @ColumnInfo(name = "widget_id") val widgetId: String?,
    @ColumnInfo(name = "width_dp") val widthDp: Int,
    @ColumnInfo(name = "height_dp") val heightDp: Int,
    /** Last validated tree for this copy's size, or null before the first render. */
    @ColumnInfo(name = "tree_json") val treeJson: String?,
    @ColumnInfo(name = "pinned_at") val pinnedAt: Long,
)
