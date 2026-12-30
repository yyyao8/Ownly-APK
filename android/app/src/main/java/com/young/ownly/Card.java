package com.young.ownly;

import android.graphics.*;
import android.text.TextPaint;
import android.text.TextUtils;
import org.json.*;
import java.util.*;

final class Card {
    private static final int INK=0xff193447, AQUA=0xff44c4ba, LINE=0xffdbe9ee;
    private static final int[] COLORS={AQUA,0xff72b8ea,0xffffd494,0xffa3a8ed};
    private final TextPaint p = new TextPaint(Paint.ANTI_ALIAS_FLAG);
    private final Canvas c;
    private final float w,h,u;
    private final boolean hidden;
    private boolean transparent;
    private final Bitmap bitmap;

    static Bitmap draw(JSONObject data, JSONObject account, int size, boolean hidden, boolean transparent, int width, int height, float density) {
        Card card = new Card(width,height,density,size,hidden);
        card.transparent=transparent;
        card.render(data,account,size);
        return card.bitmap;
    }

    private Card(int width,int height,float density,int size,boolean hide) {
        w=width; h=height; hidden=hide;
        u=Math.min(w/(size==0?160:320),h/(size==2?336:152));
        float scale=Math.min(density,1024f/Math.max(w,h));
        bitmap=Bitmap.createBitmap(Math.round(w*scale),Math.round(h*scale),Bitmap.Config.ARGB_8888);
        c=new Canvas(bitmap);
        c.scale(scale,scale);
    }

    private void label(String text,float x,float y,float width,float font,boolean bold,Paint.Align align) {
        p.setStyle(Paint.Style.FILL);
        p.setColor(INK);
        p.setTextAlign(align);
        p.setFakeBoldText(bold);
        p.setTextSize(font*u);
        float ratio=width/Math.max(1,p.measureText(text));
        p.setTextSize(font*u*Math.min(1,Math.max(.56f,ratio)));
        String value=TextUtils.ellipsize(text,p,width,TextUtils.TruncateAt.END).toString();
        if(transparent) {
            p.setColor(Color.WHITE);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(2.4f*u);
            c.drawText(value,x,y-(p.ascent()+p.descent())/2,p);
            p.setStyle(Paint.Style.FILL);
            p.setColor(INK);
        }
        c.drawText(value,x,y-(p.ascent()+p.descent())/2,p);
    }

    private String money(double n) {
        return hidden ? "¥ ****" : String.format(Locale.CHINA,"¥%,.2f",n);
    }

    private void line(float x,float y,float end,float bottom) {
        p.setColor(LINE); p.setStrokeWidth(1.3f*u);
        c.drawLine(x,y,end,bottom,p);
    }

    private void render(JSONObject d,JSONObject account,int size) {
        boolean small=size==0, large=size==2;
        float pad=(small?12:17)*u;
        float top=h*(large?.095f:.175f);
        float eye=w*(small?.59f:.35f);
        float add=w*(small?.84f:.915f);
        p.setColor(Color.WHITE);
        if(!transparent) c.drawRoundRect(0,0,w,h,18*u,18*u,p);
        p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(u); p.setColor(LINE);
        if(!transparent) c.drawRoundRect(u,u,w-u,h-u,18*u,18*u,p);
        if(transparent) {
            p.setStyle(Paint.Style.FILL);
            p.setColor(Color.WHITE);
            c.drawOval(eye-10*u,top-7*u,eye+10*u,top+7*u,p);
            c.drawCircle(add,top,14*u,p);
            p.setStyle(Paint.Style.STROKE);
        }
        p.setColor(INK); p.setStrokeWidth(1.7f*u);
        c.drawOval(eye-9*u,top-6*u,eye+9*u,top+6*u,p);
        c.drawCircle(eye,top,2.6f*u,p);
        if(hidden) c.drawLine(eye-8*u,top-8*u,eye+8*u,top+8*u,p);
        p.setStyle(Paint.Style.FILL); p.setColor(AQUA);
        c.drawCircle(add,top,13*u,p);
        p.setColor(Color.WHITE); p.setStrokeWidth(2*u);
        c.drawLine(add-7*u,top,add+7*u,top,p);
        c.drawLine(add,top-7*u,add,top+7*u,p);

        Paint.Align left=Paint.Align.LEFT, right=Paint.Align.RIGHT;
        label(account.optString("name","当前余额"),pad,top,eye-pad-13*u,14,true,left);
        double income=d.optDouble("income",0), expense=d.optDouble("expense",0);
        String balance=money(account.optDouble("balance",0));
        if (small) {
            label(balance,pad,h*.415f,w-2*pad,27,true,left);
            line(pad,h*.59f,w-pad,h*.59f);
            label("本月支出",pad,h*.76f,w*.34f,12,false,left);
            label(money(expense),w-pad,h*.76f,w*.64f-pad,15,true,right);
            return;
        }
        if (large) {
            label(balance,pad,h*.196f,w-2*pad,32,true,left);
            line(pad,h*.287f,w-pad,h*.287f);
            chart(d.optJSONArray("categories"),expense);
            line(pad,h*.718f,w-pad,h*.718f);
            line(w/2,h*.76f,w/2,h*.89f);
            for(int i=0;i<2;i++) {
                float x=pad+i*w/2;
                label(i==0?"本月收入":"本月支出",x,h*.784f,w/2-2*pad,13,false,left);
                label(money(i==0?income:expense),x,h*.86f,w/2-2*pad,20,true,left);
            }
        } else {
            label(balance,pad,h*.51f,w*.48f-pad,27,true,left);
            line(w*.5f,h*.32f,w*.5f,h*.68f);
            for(int i=0;i<2;i++) {
                float y=h*(.411f+i*.19f);
                label(i==0?"本月收入":"本月支出",w*.54f,y,w*.17f,13,false,left);
                label(money(i==0?income:expense),w-pad,y,w*.28f-pad,15,true,right);
            }
        }
        float y=h*(large?.936f:.82f);
        p.setColor(hidden||income+expense==0?LINE:0xffffae99);
        c.drawRoundRect(pad,y-4*u,w-pad,y+4*u,4*u,4*u,p);
        if(!hidden && income>0) {
            p.setColor(AQUA);
            c.drawRoundRect(pad,y-4*u,pad+(w-2*pad)*(float)(income/(income+expense)),y+4*u,4*u,4*u,p);
        }
    }

    private void chart(JSONArray categories,double total) {
        List<JSONObject> rows=new ArrayList<>();
        if(!hidden && categories!=null) for(int i=0;i<categories.length();i++) {
            JSONObject row=categories.optJSONObject(i);
            if(row!=null && row.optDouble("amount",0)>0) rows.add(row);
        }
        Collections.sort(rows,(a,b)->Double.compare(b.optDouble("amount"),a.optDouble("amount")));
        float x=w*.265f,y=h*.5f,r=54*u;
        RectF ring=new RectF(x-r,y-r,x+r,y+r);
        p.setColor(LINE); p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(17*u);
        c.drawOval(ring,p);
        int count=Math.min(4,rows.size());
        double used=0;
        for(int i=0;i<count && total>0;i++) {
            JSONObject row=rows.get(i);
            boolean rest=i==3 && rows.size()>4;
            double share=rest?1-used:row.optDouble("amount")/total;
            p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(17*u); p.setColor(COLORS[i]);
            c.drawArc(ring,(float)(used*360-90),(float)(share*360),false,p);
            used+=share;
            float cy=y+(i-(count-1)/2f)*30*u;
            p.setStyle(Paint.Style.FILL);
            c.drawCircle(w*.565f,cy,6*u,p);
            label(rest?"其余分类":row.optString("name"),w*.61f,cy,w*.18f,14,false,Paint.Align.LEFT);
            label(Math.round(100*share)+"%",w*.945f,cy,w*.15f,15,true,Paint.Align.RIGHT);
        }
        if(count==0) label(hidden?"已隐藏":"暂无支出",w*.73f,y,w*.37f,14,false,Paint.Align.CENTER);
        label("本月支出",x,y-12*u,76*u,12,false,Paint.Align.CENTER);
        label(money(total),x,y+10*u,81*u,17,true,Paint.Align.CENTER);
    }
}
