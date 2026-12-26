package com.alphonso.studio;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

final class StagedExports {
    static final int CHUNK_BYTES = 64 * 1024;
    static final int MAX_BASE64_CHUNK = ((CHUNK_BYTES + 2) / 3) * 4;
    private static final long MAX_BYTES = 128L * 1024 * 1024;
    private static final long EXPIRY_MS = 24L * 60 * 60 * 1000;
    private final File directory;

    StagedExports(File directory) {
        this.directory = directory;
    }

    String begin() throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) {
            throw new IOException("Export staging is unavailable.");
        }
        File[] expired = directory.listFiles(file -> file.getName().endsWith(".stage") &&
            file.lastModified() < System.currentTimeMillis() - EXPIRY_MS);
        if (expired != null) {
            for (File file : expired) file.delete();
        }
        String id = UUID.randomUUID().toString();
        if (!path(id).createNewFile()) throw new IOException("Could not create the export staging file.");
        return id;
    }

    void append(String id, long offset, byte[] data) throws IOException {
        File stage = path(id);
        if (data.length == 0 || data.length > CHUNK_BYTES || offset < 0 ||
            offset > MAX_BYTES - data.length || !stage.isFile() || stage.length() != offset) {
            throw new IOException("The export data is incomplete or out of order.");
        }
        try (FileOutputStream output = new FileOutputStream(stage, true)) {
            output.write(data);
        }
    }

    void validate(String id, long length, String mime) throws IOException {
        File stage = path(id);
        if (length <= 0 || length > MAX_BYTES || !stage.isFile() || stage.length() != length) {
            throw new IOException("The export file is incomplete.");
        }
        if (!"application/pdf".equals(mime)) return;
        try (RandomAccessFile input = new RandomAccessFile(stage, "r")) {
            byte[] header = new byte[5];
            input.readFully(header);
            byte[] tail = new byte[(int) Math.min(length, 64)];
            input.seek(length - tail.length);
            input.readFully(tail);
            if (!"%PDF-".equals(new String(header, StandardCharsets.US_ASCII)) ||
                !new String(tail, StandardCharsets.US_ASCII).trim().endsWith("%%EOF")) {
                throw new IOException("The generated PDF is incomplete.");
            }
        }
    }

    void copyTo(String id, long length, OutputStream destination) throws IOException {
        try (FileInputStream input = new FileInputStream(path(id))) {
            byte[] buffer = new byte[CHUNK_BYTES];
            long written = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (read > length - written) throw new IOException("The export file changed during saving.");
                destination.write(buffer, 0, read);
                written += read;
            }
            if (written != length) throw new IOException("The export ended before all bytes were saved.");
        }
    }

    void discard(String id) {
        if (id != null) path(id).delete();
    }

    private File path(String id) {
        if (id == null || !id.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")) {
            throw new IllegalArgumentException("Invalid export reference.");
        }
        return new File(directory, id + ".stage");
    }
}
