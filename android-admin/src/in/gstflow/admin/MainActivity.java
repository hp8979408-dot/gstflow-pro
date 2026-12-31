package in.gstflow.admin;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    // Permanent default cloud URL — connects automatically over Wi-Fi, 4G, and 5G with zero setup
    private static final String DEFAULT_CLOUD_URL = "https://gstflow-admin-hub-926254607223.asia-southeast1.run.app";
    private static final String PREFS = "gstflow_admin_prefs";
    private static final String KEY_URL = "server_url";
    private static final String OFFLINE_URL = "file:///android_asset/offline.html";

    private WebView webView;
    private ProgressBar progressBar;
    private TextView subtitleView;
    private SharedPreferences prefs;
    private boolean loadFailed = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        try {
            getWindow().setStatusBarColor(Color.parseColor("#041317"));
            getWindow().setNavigationBarColor(Color.parseColor("#03090e"));
        } catch (Exception ignored) {}

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#03090e"));

        // Executive Top Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#041317"));
        int padH = dp(12), padV = dp(10);
        topBar.setPadding(padH, padV, padH, padV);

        LinearLayout titleWrap = new LinearLayout(this);
        titleWrap.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams twLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        titleWrap.setLayoutParams(twLp);

        TextView title = new TextView(this);
        title.setText("GSTFlow Admin v5.0");
        title.setTextColor(Color.parseColor("#f1f5f9"));
        title.setTextSize(15f);
        title.setTypeface(Typeface.DEFAULT_BOLD);

        subtitleView = new TextView(this);
        subtitleView.setText("Made by Ankit Patel • Always-On Sync");
        subtitleView.setTextColor(Color.parseColor("#4ade80"));
        subtitleView.setTextSize(10.5f);
        titleWrap.addView(title);
        titleWrap.addView(subtitleView);

        Button btnChrome = makeBarButton("Chrome", "#059669");
        btnChrome.setOnClickListener(v -> openExternalBrowser(getActiveUrl()));

        Button btnServer = makeBarButton("Server", "#0e7490");
        LinearLayout.LayoutParams srvLp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        srvLp.leftMargin = dp(6);
        btnServer.setLayoutParams(srvLp);
        btnServer.setOnClickListener(v -> showServerDialog());

        Button btnReload = makeBarButton("↻", "#102a30");
        LinearLayout.LayoutParams rlLp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        rlLp.leftMargin = dp(6);
        btnReload.setLayoutParams(rlLp);
        btnReload.setOnClickListener(v -> connectDefaultOrSaved());

        topBar.addView(titleWrap);
        topBar.addView(btnChrome);
        topBar.addView(btnServer);
        topBar.addView(btnReload);

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(3)));
        progressBar.setMax(100);
        try {
            progressBar.getProgressDrawable().setColorFilter(Color.parseColor("#4ade80"), android.graphics.PorterDuff.Mode.SRC_IN);
        } catch (Exception ignored) {}
        progressBar.setVisibility(View.GONE);

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        webView.setBackgroundColor(Color.parseColor("#03090e"));
        webView.setAlpha(0f);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setLoadWithOverviewMode(true);
        ws.setUseWideViewPort(true);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setAllowFileAccessFromFileURLs(false);
        ws.setAllowUniversalAccessFromFileURLs(false);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void openServerDialog() {
                runOnUiThread(() -> showServerDialog());
            }

            @JavascriptInterface
            public void retryConnect() {
                runOnUiThread(() -> connectDefaultOrSaved());
            }

            @JavascriptInterface
            public void openInBrowser(String url) {
                runOnUiThread(() -> openExternalBrowser(isValidServerUrl(url) ? url : getActiveUrl()));
            }
        }, "AndroidHost");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
                progressBar.setVisibility(newProgress < 100 ? View.VISIBLE : View.GONE);
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
                // Google blocks OAuth inside embedded WebViews; open in Chrome once (tip: Add to Home Screen for full-screen standalone app)
                if (host.contains("accounts.google.com") || host.contains("oauth")) {
                    openExternalBrowser(getActiveUrl());
                    Toast.makeText(MainActivity.this, "Google Sign-In requires Chrome. Tip: tap ⋮ → Add to Home Screen!", Toast.LENGTH_LONG).show();
                    return true;
                }
                return !(scheme != null && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https")));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    loadFailed = true;
                    view.animate().alpha(1f).setDuration(260).start();
                    view.loadUrl(OFFLINE_URL);
                    Toast.makeText(MainActivity.this, "Cannot reach Cloud Hub — check internet connection.", Toast.LENGTH_SHORT).show();
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.animate().alpha(1f).setDuration(320).start();
                if (!loadFailed && url != null && !url.startsWith("file:")) {
                    boolean isDef = getActiveUrl().equals(DEFAULT_CLOUD_URL);
                    subtitleView.setText((isDef ? "Cloud Live v5.0" : "Custom Server") + " • Made by Ankit Patel");
                }
            }
        });

        root.addView(topBar);
        root.addView(progressBar);
        root.addView(webView);
        setContentView(root);

        connectDefaultOrSaved();
    }

    private String getActiveUrl() {
        String custom = prefs.getString(KEY_URL, "").trim();
        return isValidServerUrl(custom) ? custom : DEFAULT_CLOUD_URL;
    }

    private void openExternalBrowser(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            startActivity(intent);
        } catch (Exception ex) {
            Toast.makeText(this, "No browser found to open link.", Toast.LENGTH_SHORT).show();
        }
    }

    private Button makeBarButton(String label, String hexBg) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(11.5f);
        b.setTextColor(Color.WHITE);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setBackgroundColor(Color.parseColor(hexBg));
        b.setPadding(dp(10), dp(5), dp(10), dp(5));
        b.setMinimumHeight(dp(34));
        b.setMinHeight(dp(34));
        b.setMinimumWidth(dp(36));
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void connectDefaultOrSaved() {
        loadFailed = false;
        String url = getActiveUrl();
        subtitleView.setText("Connecting • Made by Ankit Patel");
        webView.loadUrl(url);
    }

    private boolean isValidServerUrl(String url) {
        if (url == null || url.isEmpty()) return false;
        String low = url.toLowerCase();
        return low.startsWith("https://") || low.startsWith("http://");
    }

    private void showServerDialog() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(12), dp(20), dp(4));

        TextView hint = new TextView(this);
        hint.setText("By default this app connects automatically to the live Cloud Hub over Wi-Fi, 4G, and 5G. Leave blank or tap 'Use Default Cloud' unless overriding with a local Wi-Fi PC URL:");
        hint.setTextSize(12f);
        box.addView(hint);

        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint(DEFAULT_CLOUD_URL);
        input.setText(prefs.getString(KEY_URL, ""));
        input.setSingleLine(true);
        box.addView(input);

        new AlertDialog.Builder(this)
            .setTitle("Server Override (Optional)")
            .setView(box)
            .setPositiveButton("Save & Connect", (d, w) -> {
                String raw = input.getText().toString().trim().replaceAll("/+$", "");
                if (raw.isEmpty()) {
                    prefs.edit().remove(KEY_URL).apply();
                    connectDefaultOrSaved();
                    return;
                }
                if (!raw.startsWith("http://") && !raw.startsWith("https://")) {
                    raw = "http://" + raw;
                }
                if (!isValidServerUrl(raw)) {
                    Toast.makeText(this, "Enter a valid http:// or https:// URL", Toast.LENGTH_SHORT).show();
                    return;
                }
                prefs.edit().putString(KEY_URL, raw).apply();
                connectDefaultOrSaved();
            })
            .setNeutralButton("Use Default Cloud", (d, w) -> {
                prefs.edit().remove(KEY_URL).apply();
                connectDefaultOrSaved();
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack() && !OFFLINE_URL.equals(webView.getUrl())) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
