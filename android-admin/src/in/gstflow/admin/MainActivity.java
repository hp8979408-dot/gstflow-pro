package in.gstflow.admin;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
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
            getWindow().setStatusBarColor(Color.parseColor("#0a101d"));
            getWindow().setNavigationBarColor(Color.parseColor("#070b14"));
        } catch (Exception ignored) {}

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#070b14"));

        // Executive Top Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#0a101d"));
        int padH = dp(14), padV = dp(10);
        topBar.setPadding(padH, padV, padH, padV);

        LinearLayout titleWrap = new LinearLayout(this);
        titleWrap.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams twLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        titleWrap.setLayoutParams(twLp);

        TextView title = new TextView(this);
        title.setText("GSTFlow Admin");
        title.setTextColor(Color.parseColor("#f1f5f9"));
        title.setTextSize(15f);
        title.setTypeface(Typeface.DEFAULT_BOLD);

        subtitleView = new TextView(this);
        subtitleView.setText("Made by Ankit Patel • 4G/5G & Wi-Fi");
        subtitleView.setTextColor(Color.parseColor("#d4af37"));
        subtitleView.setTextSize(11f);
        titleWrap.addView(title);
        titleWrap.addView(subtitleView);

        Button btnServer = makeBarButton("Server", "#1e3a8a");
        btnServer.setOnClickListener(v -> showServerDialog());

        Button btnReload = makeBarButton("Reload", "#172136");
        LinearLayout.LayoutParams rlLp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        rlLp.leftMargin = dp(8);
        btnReload.setLayoutParams(rlLp);
        btnReload.setOnClickListener(v -> connectSavedOrOffline());

        topBar.addView(titleWrap);
        topBar.addView(btnServer);
        topBar.addView(btnReload);

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(3)));
        progressBar.setMax(100);
        progressBar.setVisibility(View.GONE);

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        webView.setBackgroundColor(Color.parseColor("#070b14"));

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
        ws.setCacheMode(WebSettings.LOAD_NO_CACHE);

        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void openServerDialog() {
                runOnUiThread(() -> showServerDialog());
            }

            @JavascriptInterface
            public void retryConnect() {
                runOnUiThread(() -> connectSavedOrOffline());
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
                String scheme = request.getUrl().getScheme();
                return !(scheme != null && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https")));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    loadFailed = true;
                    view.loadUrl(OFFLINE_URL);
                    Toast.makeText(MainActivity.this, "Cannot reach PC server — verify Wi-Fi/4G URL.", Toast.LENGTH_SHORT).show();
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!loadFailed && url != null && !url.startsWith("file:")) {
                    subtitleView.setText("Connected • Made by Ankit Patel");
                }
            }
        });

        root.addView(topBar);
        root.addView(progressBar);
        root.addView(webView);
        setContentView(root);

        connectSavedOrOffline();
    }

    private Button makeBarButton(String label, String hexBg) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(12f);
        b.setTextColor(Color.WHITE);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setBackgroundColor(Color.parseColor(hexBg));
        b.setPadding(dp(12), dp(6), dp(12), dp(6));
        b.setMinimumHeight(dp(34));
        b.setMinHeight(dp(34));
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void connectSavedOrOffline() {
        loadFailed = false;
        String url = prefs.getString(KEY_URL, "").trim();
        if (isValidServerUrl(url)) {
            subtitleView.setText("Connecting • Made by Ankit Patel");
            webView.loadUrl(url);
        } else {
            subtitleView.setText("Made by Ankit Patel • Setup Required");
            webView.loadUrl(OFFLINE_URL);
        }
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
        hint.setText("Paste your 4G/5G HTTPS URL (e.g. https://xxxx.trycloudflare.com) or Office Wi-Fi URL (e.g. http://192.168.1.15:4877):");
        hint.setTextSize(12.5f);
        box.addView(hint);

        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://xxxx.trycloudflare.com");
        input.setText(prefs.getString(KEY_URL, ""));
        input.setSingleLine(true);
        box.addView(input);

        new AlertDialog.Builder(this)
            .setTitle("PC Server Address")
            .setView(box)
            .setPositiveButton("Connect", (d, w) -> {
                String raw = input.getText().toString().trim().replaceAll("/+$", "");
                if (!raw.startsWith("http://") && !raw.startsWith("https://")) {
                    raw = (raw.contains(".trycloudflare.com") ? "https://" : "http://") + raw;
                }
                if (!isValidServerUrl(raw)) {
                    Toast.makeText(this, "Enter a valid http:// or https:// URL", Toast.LENGTH_SHORT).show();
                    return;
                }
                prefs.edit().putString(KEY_URL, raw).apply();
                connectSavedOrOffline();
            })
            .setNeutralButton("Clear", (d, w) -> {
                prefs.edit().remove(KEY_URL).apply();
                connectSavedOrOffline();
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
