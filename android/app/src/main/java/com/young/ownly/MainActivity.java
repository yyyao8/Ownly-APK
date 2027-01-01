package com.young.ownly;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private String getVersion(){
        try{return getPackageManager().getPackageInfo(getPackageName(),0).versionName;}
        catch(Exception ignored){return "";}
    }
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        WidgetPlugin.lock(this);
        registerPlugin(OwnlyDocuments.class);
        registerPlugin(com.young.ownly.AppUpdaterPlugin.class);
        registerPlugin(com.young.ownly.WidgetPlugin.class);
        if ("1.1.1-test".equals(getVersion())) SessionVault.erase(this);
        else registerPlugin(SessionVault.class);
        super.onCreate(savedInstanceState);
    }
}
