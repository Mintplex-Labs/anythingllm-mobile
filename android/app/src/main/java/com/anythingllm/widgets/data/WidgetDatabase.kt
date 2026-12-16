package com.anythingllm.widgets.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

/**
 * Home screen widgets: scripts, state, hosts, encrypted secrets and pinned copies. Kept apart from
 * `downloads.db` so it can be excluded from backup on its own (secret ciphertext is useless on
 * another device because the Keystore key does not travel with it).
 */
@Database(
    entities = [WidgetEntity::class, WidgetHostEntity::class, WidgetSecretEntity::class, WidgetInstanceEntity::class],
    version = 1,
    exportSchema = false,
)
abstract class WidgetDatabase : RoomDatabase() {
    abstract fun widgetDao(): WidgetDao

    companion object {
        const val DATABASE_NAME = "widgets.db"

        @Volatile
        private var INSTANCE: WidgetDatabase? = null

        fun getInstance(context: Context): WidgetDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    WidgetDatabase::class.java,
                    DATABASE_NAME,
                )
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
