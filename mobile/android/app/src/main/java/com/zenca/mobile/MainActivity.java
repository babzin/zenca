package com.zenca.mobile;

import android.app.Activity;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private final FourPressSequenceDetector detector = new FourPressSequenceDetector();
    private TextView progressText;
    private TextView statusText;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setPadding(dp(24), dp(40), dp(24), dp(24));
        root.setBackgroundColor(0xFFF7F8FA);

        TextView title = new TextView(this);
        title.setText("Zenca Android feasibility test");
        title.setTextColor(0xFF172033);
        title.setTextSize(24);
        title.setGravity(Gravity.CENTER);
        root.addView(title, matchWrap());

        TextView explanation = new TextView(this);
        explanation.setText(
                "Foreground-only volume-key experiment. Press Volume Down four times "
                        + "within three seconds to test local detection."
        );
        explanation.setTextColor(0xFF4B5563);
        explanation.setTextSize(16);
        explanation.setGravity(Gravity.CENTER);
        explanation.setPadding(0, dp(20), 0, dp(24));
        root.addView(explanation, matchWrap());

        TextView safetyNotice = new TextView(this);
        safetyNotice.setText(
                "TEST MODE ONLY\nNo SOS is created. No location is read. "
                        + "No trusted contact or emergency service is contacted. "
                        + "Volume Down continues to control the device volume."
        );
        safetyNotice.setTextColor(0xFF7C2D12);
        safetyNotice.setTextSize(14);
        safetyNotice.setGravity(Gravity.CENTER);
        safetyNotice.setPadding(dp(16), dp(16), dp(16), dp(16));
        safetyNotice.setBackgroundColor(0xFFFFEDD5);
        root.addView(safetyNotice, matchWrap());

        progressText = new TextView(this);
        progressText.setTextColor(0xFF172033);
        progressText.setTextSize(20);
        progressText.setGravity(Gravity.CENTER);
        progressText.setPadding(0, dp(32), 0, dp(12));
        root.addView(progressText, matchWrap());

        statusText = new TextView(this);
        statusText.setTextColor(0xFF374151);
        statusText.setTextSize(15);
        statusText.setGravity(Gravity.CENTER);
        statusText.setPadding(0, 0, 0, dp(24));
        root.addView(statusText, matchWrap());

        Button resetButton = new Button(this);
        resetButton.setText("Reset test");
        resetButton.setOnClickListener(view -> resetTest());
        root.addView(resetButton, matchWrap());

        setContentView(root);
        resetTest();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_VOLUME_DOWN && event.getRepeatCount() == 0) {
            boolean completed = detector.registerPress(SystemClock.elapsedRealtime());
            if (completed) {
                progressText.setText("Sequence detected");
                statusText.setText(
                        "Four presses detected while the app was visible. "
                                + "This is only a local test; no alert was sent."
                );
            } else {
                progressText.setText(
                        detector.getPressCount() + " / " + detector.getRequiredPresses()
                );
                statusText.setText("Keep the app open. The test window is three seconds.");
            }
        }

        // Preserve normal Android volume behaviour; this app does not capture
        // or suppress the system volume control.
        return super.onKeyDown(keyCode, event);
    }

    private void resetTest() {
        detector.reset();
        progressText.setText("0 / 4");
        statusText.setText("Waiting for Volume Down presses.");
    }

    private LinearLayout.LayoutParams matchWrap() {
        return new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
