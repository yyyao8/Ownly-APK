package com.young.ownly;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.security.KeyStore;
import java.nio.charset.StandardCharsets;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name="SessionVault")
public class SessionVault extends Plugin {
    private static final String ALIAS="ownly.refresh.v1";
    static AtomicFile file(Context c) {
        return new AtomicFile(new File(c.getNoBackupFilesDir(), ALIAS));
    }
    private static KeyStore keys() throws Exception {
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        return ks;
    }
    private static SecretKey key(boolean create) throws Exception {
        KeyStore ks=keys();
        if(ks.containsAlias(ALIAS)) return (SecretKey)ks.getKey(ALIAS,null);
        if(!create) throw new IOException();
        KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return g.generateKey();
    }
    static synchronized boolean erase(Context c) {
        AtomicFile f=file(c);
        f.delete();
        try { keys().deleteEntry(ALIAS); return true; }
        catch(Exception ignored){return !f.getBaseFile().exists();}
    }
    @PluginMethod public void clear(PluginCall call){
        if(erase(getContext()))call.resolve();else call.reject("Could not clear session");
    }
    @PluginMethod public void save(PluginCall call){
        synchronized(SessionVault.class){
            AtomicFile f=file(getContext());
            FileOutputStream out=null;
            try {
                String value=call.getString("value");
                if(value==null || value.length()>16384)throw new IOException();
                Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE,key(true));
                if(cipher.getIV().length!=12)throw new IOException();
                byte[] encrypted=cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
                out=f.startWrite();
                out.write(cipher.getIV());out.write(encrypted);f.finishWrite(out);
                call.resolve();
            }catch(Exception ignored){if(out!=null)f.failWrite(out);call.reject("Could not remember session");}
        }
    }
    @PluginMethod public void load(PluginCall call){
        synchronized(SessionVault.class){
            try{
                AtomicFile f=file(getContext());
                JSObject result=new JSObject();
                if(f.getBaseFile().exists()){
                    byte[] bytes=f.readFully();
                    Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,bytes,0,12));
                    result.put("value",new String(cipher.doFinal(bytes,12,bytes.length-12),StandardCharsets.UTF_8));
                }
                call.resolve(result);
            }catch(Exception ignored){erase(getContext());call.reject("Invalid saved session");}
        }
    }
}
