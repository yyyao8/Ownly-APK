package com.young.ownly;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(com.young.ownly.AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
