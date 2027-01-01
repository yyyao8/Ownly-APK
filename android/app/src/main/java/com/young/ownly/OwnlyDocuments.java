package com.young.ownly;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;

@CapacitorPlugin(name="OwnlyDocuments")
public class OwnlyDocuments extends Plugin {
    @PluginMethod public void feedback(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:yoyostudiolab@gmail.com")));
            call.resolve();
        } catch (Exception ex) {call.reject("无法打开邮件应用");}
    }
    private volatile byte[] pending;

    @PluginMethod public synchronized void save(PluginCall call) {
        if (pending!=null) {call.reject("已有保存操作");return;}
        try {
            pending=Base64.decode(call.getString("data"),Base64.DEFAULT);
            // Keep file contents out of the Android activity saved-state bundle.
            call.getData().remove("data");
        } catch (Exception ex) {pending=null;call.reject("文件生成失败");return;}
        boolean csv = "csv".equals(call.getString("format"));
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(csv ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            .putExtra(Intent.EXTRA_TITLE, "Ownly-"+System.currentTimeMillis()+(csv?".csv":".xlsx"));
        try { startActivityForResult(call,intent,"write"); }
        catch(Exception ex){pending=null;call.reject("无法选择文件");}
    }
    @ActivityCallback private void write(PluginCall call, ActivityResult result) {
        byte[] bytes=pending;
        pending=null;
        if(call==null)return;
        if(bytes==null){call.reject("请重新导出");return;}
        Intent data=result.getData();
        if(result.getResultCode()!=Activity.RESULT_OK||data==null||data.getData()==null){call.reject("已取消保存");return;}
        try(OutputStream stream=getContext().getContentResolver().openOutputStream(data.getData(),"wt")){
            stream.write(bytes);
        }catch(Exception ex){call.reject("文件写入失败");return;}
        call.resolve();
    }
}
