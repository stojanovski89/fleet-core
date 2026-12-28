# Keep Retrofit & Gson DTOs intact if minification is enabled later
-keep class com.fleetcore.app.data.remote.** { *; }
-keep class com.fleetcore.app.data.local.** { *; }
