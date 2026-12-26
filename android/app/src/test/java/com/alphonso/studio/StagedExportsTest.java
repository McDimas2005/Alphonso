package com.alphonso.studio;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Random;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class StagedExportsTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();

    @Test
    public void multiMegabytePdfSurvivesPickerRecreation() throws IOException {
        File directory = new File(temp.getRoot(), "staging");
        StagedExports beforePicker = new StagedExports(directory);
        String id = beforePicker.begin();
        byte[] pdf = pdfBytes(3_400_143);
        for (int offset = 0; offset < pdf.length; offset += StagedExports.CHUNK_BYTES) {
            beforePicker.append(id, offset, Arrays.copyOfRange(pdf, offset,
                Math.min(pdf.length, offset + StagedExports.CHUNK_BYTES)));
        }
        beforePicker.validate(id, pdf.length, "application/pdf");

        StagedExports afterPicker = new StagedExports(directory);
        afterPicker.validate(id, pdf.length, "application/pdf");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        afterPicker.copyTo(id, pdf.length, output);
        assertArrayEquals(pdf, output.toByteArray());
        afterPicker.discard(id);
        assertThrows(IOException.class, () -> afterPicker.validate(id, pdf.length, "application/pdf"));
    }

    @Test
    public void incompleteAndOutOfOrderPdfCannotReachThePicker() throws IOException {
        StagedExports files = new StagedExports(new File(temp.getRoot(), "staging"));
        String id = files.begin();
        byte[] pdf = pdfBytes(1_024);
        byte[] incomplete = Arrays.copyOf(pdf, pdf.length - 6);
        assertThrows(IOException.class, () -> files.append(id, 1, pdf));
        files.append(id, 0, incomplete);
        assertThrows(IOException.class, () -> files.validate(id, pdf.length, "application/pdf"));
        assertThrows(IOException.class, () -> files.validate(id, incomplete.length, "application/pdf"));
        files.discard(id);
    }

    @Test
    public void destinationFailureDoesNotCorruptStagedBytes() throws IOException {
        StagedExports files = new StagedExports(new File(temp.getRoot(), "staging"));
        String id = files.begin();
        byte[] data = "A score\n".getBytes(StandardCharsets.UTF_8);
        files.append(id, 0, data);
        OutputStream failingDestination = new OutputStream() {
            @Override
            public void write(int value) throws IOException {
                throw new IOException("Test destination has no space");
            }
        };
        assertThrows(IOException.class, () -> files.copyTo(id, data.length, failingDestination));
        ByteArrayOutputStream retry = new ByteArrayOutputStream();
        files.copyTo(id, data.length, retry);
        assertArrayEquals(data, retry.toByteArray());
        files.discard(id);
    }

    private static byte[] pdfBytes(int length) {
        byte[] bytes = new byte[length];
        new Random(0).nextBytes(bytes);
        byte[] header = "%PDF-1.4\n".getBytes(StandardCharsets.US_ASCII);
        byte[] tail = "%%EOF\n".getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(header, 0, bytes, 0, header.length);
        System.arraycopy(tail, 0, bytes, bytes.length - tail.length, tail.length);
        return bytes;
    }
}
