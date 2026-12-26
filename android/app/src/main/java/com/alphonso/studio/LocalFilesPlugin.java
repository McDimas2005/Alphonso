package com.alphonso.studio;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;

@CapacitorPlugin(name = "LocalFiles")
public class LocalFilesPlugin extends Plugin {
    private StagedExports exports;
    private String pendingExport;

    @Override
    public void load() {
        exports = new StagedExports(new File(getContext().getFilesDir(), "staged-exports"));
    }

    @PluginMethod
    public void beginExport(PluginCall call) {
        try {
            call.resolve(new JSObject().put("id", exports.begin()));
        } catch (IOException error) {
            call.reject("Could not prepare the export. Check available storage and try again.");
        }
    }

    @PluginMethod
    public void appendExport(PluginCall call) {
        String id = call.getString("id");
        String data = call.getString("data", "");
        if (data.isEmpty() || data.length() > StagedExports.MAX_BASE64_CHUNK || (id != null && id.equals(pendingExport))) {
            call.reject("Invalid export chunk.");
            return;
        }
        try {
            exports.append(id, call.getInt("offset", -1), Base64.decode(data, Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException error) {
            call.reject("Could not prepare the export. Check available storage and try again.");
        }
    }

    @PluginMethod
    public void discardExport(PluginCall call) {
        String id = call.getString("id");
        try {
            if (id != null && !id.equals(pendingExport)) exports.discard(id);
            call.resolve();
        } catch (IllegalArgumentException error) {
            call.reject("Invalid export reference.");
        }
    }

    @PluginMethod
    public void save(PluginCall call) {
        String id = call.getString("id");
        String mime = call.getString("mime", "");
        String name = call.getString("name", "");
        if (name.isEmpty() || name.length() > 150 ||
            (!"application/pdf".equals(mime) && !"text/plain".equals(mime))) {
            call.reject("An export name and supported file type are required.");
            return;
        }
        if (pendingExport != null) {
            call.reject("Finish the current save before exporting another score.");
            return;
        }
        try {
            exports.validate(id, call.getInt("length", -1), mime);
        } catch (IOException | IllegalArgumentException error) {
            call.reject("The export is incomplete. Generate the file again before saving.");
            return;
        }

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        intent.putExtra(Intent.EXTRA_TITLE, name);
        pendingExport = id;
        try {
            // Capacitor persists this call in the Activity Bundle. It must contain only file metadata.
            startActivityForResult(call, intent, "onSave");
        } catch (ActivityNotFoundException | IllegalStateException | SecurityException error) {
            pendingExport = null;
            call.reject("Android could not open the save picker.");
        }
    }

    @ActivityCallback
    private void onSave(PluginCall call, ActivityResult result) {
        if (call != null) bridge.execute(() -> finishSave(call, result));
    }

    private void finishSave(PluginCall call, ActivityResult result) {
        String id = call.getString("id");
        Intent data = result.getData();
        Uri target = data != null ? data.getData() : null;
        boolean saved = false;
        boolean failed = false;
        try {
            if (result.getResultCode() == Activity.RESULT_OK && target != null) {
                int length = call.getInt("length", -1);
                exports.validate(id, length, call.getString("mime", ""));
                try (OutputStream output = getContext().getContentResolver().openOutputStream(target, "wt")) {
                    if (output == null) throw new IOException("Output unavailable.");
                    exports.copyTo(id, length, output);
                }
                saved = true;
            }
        } catch (IOException | RuntimeException error) {
            deleteIncompleteDocument(target);
            failed = true;
        } finally {
            pendingExport = null;
            if (id != null) exports.discard(id);
        }
        if (failed) call.reject("The file could not be saved. Try another folder or check available storage.");
        else call.resolve(new JSObject().put("saved", saved));
    }

    private void deleteIncompleteDocument(Uri uri) {
        if (uri == null) return;
        try {
            // ACTION_CREATE_DOCUMENT returns a new document, which may be left empty after a failed write.
            DocumentsContract.deleteDocument(getContext().getContentResolver(), uri);
        } catch (IOException | RuntimeException ignored) {
            // Providers may decline deletion. The save still reports failure.
        }
    }

    @PluginMethod
    public void copy(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            ClipboardManager clipboard = getContext().getSystemService(ClipboardManager.class);
            if (clipboard == null) {
                call.reject("Clipboard unavailable.");
                return;
            }
            clipboard.setPrimaryClip(ClipData.newPlainText("Alphonso score", call.getString("text", "")));
            call.resolve();
        });
    }
}
