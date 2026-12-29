// Host shim for exercising the actual native callbacks, timers and draw calls.
#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <string.h>
typedef int Window,Layer,GContext,GColor,AppMessageResult;
typedef void *ClickRecognizerRef;
typedef struct { int x,y,w,h; } GRect;
#define GRect(...) ((GRect){__VA_ARGS__})
enum { GColorBlack,GColorWhite,GColorGreen,GColorYellow,GColorCyan,GColorDarkGreen,GColorRed,GColorDarkGray,
 GCornerNone,GTextOverflowModeTrailingEllipsis,GTextAlignmentCenter,GTextAlignmentLeft,GTextAlignmentRight,
 BUTTON_ID_SELECT,BUTTON_ID_UP,BUTTON_ID_DOWN,BUTTON_ID_BACK };
#define FONT_KEY_GOTHIC_14_BOLD "14"
#define FONT_KEY_GOTHIC_18_BOLD "18"
#define FONT_KEY_GOTHIC_18 "18 regular"
#define FONT_KEY_GOTHIC_24_BOLD "24"
#define FONT_KEY_GOTHIC_24 "24 regular"
#define FONT_KEY_GOTHIC_28_BOLD "28"
#define fonts_get_system_font(k) (k)
// Simple glyph widths for exercising the SDK fit decision, not a font renderer.
typedef struct { int w,h; } GSize;
static GSize graphics_text_layout_get_content_size(const char *text,const char *font,GRect box,int overflow,int align){
  int width=0;
  for(;*text;text++) if((*text & 0xc0)!=0x80) width+=atoi(font)==24?10:atoi(font)==14?6:8;
  return (GSize){width,atoi(font)};
}
static struct { char text[100]; int color,bg,align; const char *font; GRect rect; } labels[32];
static int ink,paper[228],nlabels,buzzes;
static void graphics_context_set_text_color(GContext *c,int color){ink=color;}
static void graphics_draw_text(GContext *c,const char *s,const char *font,GRect rect,int overflow,int align,void *attr){
  int i=nlabels++;snprintf(labels[i].text,100,"%s",s);labels[i].color=ink;
  // Pebble clips text to the screen; keep the original bounds for motion tests.
  labels[i].bg=rect.y>=228 ? GColorBlack : paper[rect.y<0 ? 0 : rect.y];labels[i].rect=rect;
  labels[i].align=align;labels[i].font=font;
}
static int fill;
static struct {GRect rect;int color;} strokes[128];
static int nstrokes;
static void graphics_context_set_fill_color(GContext *c,int color){fill=color;}
static void graphics_fill_rect(GContext *c,GRect r,int radius,int corners){
  // Only full-width bands determine the background under a text box.
  if(r.x==0 && r.w==200) for(int i=r.y;i<r.y+r.h;i++)paper[i]=fill;
  else if(nstrokes<(int)(sizeof strokes/sizeof *strokes)) {
    strokes[nstrokes].rect=r;strokes[nstrokes++].color=fill;
  }
}
static void vibes_short_pulse(void){buzzes++;}
typedef struct {unsigned due;void (*fn)(void*);void *ctx;} AppTimer;
static unsigned clock_ms;static AppTimer timers[16];
static inline uint16_t time_ms(time_t *sec,uint16_t *ms){
  if(sec)*sec=1700000000+clock_ms/1000;
  if(ms)*ms=clock_ms%1000;
  return clock_ms%1000;
}
static AppTimer *app_timer_register(unsigned delay,void (*fn)(void*),void *ctx){
  for(int i=0;i<16;i++)if(!timers[i].fn){timers[i]=(AppTimer){clock_ms+delay,fn,ctx};return timers+i;}
  abort();
}
static void app_timer_cancel(AppTimer *t){t->fn=NULL;}
static void advance(unsigned dt){
  unsigned end=clock_ms+dt;
  for(;;){AppTimer *t=NULL;
    for(int i=0;i<16;i++)if(timers[i].fn && timers[i].due<=end && (!t||timers[i].due<t->due))t=timers+i;
    if(!t)break;
    clock_ms=t->due;AppTimer copy=*t;app_timer_cancel(t);copy.fn(copy.ctx);
  }
  clock_ms=end;
}
enum { APP_MSG_OK,DICT_OK=0,TUPLE_CSTRING=1,TUPLE_UINT,TUPLE_INT,
 MESSAGE_KEY_Op,MESSAGE_KEY_Seq,MESSAGE_KEY_Token,MESSAGE_KEY_State,MESSAGE_KEY_Store,MESSAGE_KEY_Group,
 MESSAGE_KEY_Title,MESSAGE_KEY_Qty,MESSAGE_KEY_Progress,MESSAGE_KEY_Hint,MESSAGE_KEY_Buzz,MESSAGE_KEY_Undo,
 MESSAGE_KEY_Action,MESSAGE_KEY_Rows,MESSAGE_KEY_Ref,MESSAGE_KEY_Notice,MESSAGE_KEY_Route,MESSAGE_KEY_Shared,
 MESSAGE_KEY_DetailPage,MESSAGE_KEY_Article,MESSAGE_KEY_Launch,KEYS };
typedef union {uint8_t uint8;uint16_t uint16;uint32_t uint32;} Value;
typedef struct {int type,length;const Value *value;} Tuple;
typedef struct {Tuple v[KEYS];Value numbers[KEYS];int cursor;} DictionaryIterator;
static Tuple *dict_read_next(DictionaryIterator *d){
  while(d->cursor<KEYS){Tuple *t=&d->v[d->cursor++];if(t->type)return t;}
  return NULL;
}
static Tuple *dict_read_first(DictionaryIterator *d){d->cursor=0;return dict_read_next(d);}
static Tuple *dict_find(DictionaryIterator *d,int k){return d->v[k].type?&d->v[k]:NULL;}
static int dict_write_cstring(DictionaryIterator *d,int k,const char *s){d->v[k]=(Tuple){TUPLE_CSTRING,strlen(s)+1,(const Value*)s};return 0;}
static int dict_write_uint32(DictionaryIterator *d,int k,uint32_t n){d->numbers[k].uint32=n;d->v[k]=(Tuple){TUPLE_UINT,4,&d->numbers[k]};return 0;}
static DictionaryIterator out;static int sends,send_error;
static int app_message_outbox_begin(DictionaryIterator **it){memset(&out,0,sizeof out);*it=&out;return 0;}
static int app_message_outbox_send(void){
  // SDK dictionaries own a copy of each sent value, not mutable UI buffers.
  static char saved[KEYS][80];
  for(int k=0;k<KEYS;k++) if(out.v[k].type==TUPLE_CSTRING){
    if(out.v[k].length>80)abort();
    memcpy(saved[k],out.v[k].value,out.v[k].length);
    out.v[k].value=(const Value*)saved[k];
  }
  sends++;return send_error;
}
static unsigned dirty;
static void layer_mark_dirty(Layer *l){dirty++;}
static void window_stack_pop_all(bool b){}
static Window *window_create(void){return NULL;}
static Layer *window_get_root_layer(Window *w){return NULL;}
#define ignore(x) ((void)(x))
#define layer_set_update_proc(w,f) ignore(f)
#define window_set_click_config_provider(w,f) ignore(f)
#define window_stack_push(w,b) ignore(w)
#define window_raw_click_subscribe(k,d,u,s) (ignore(d),ignore(u))
#define window_single_click_subscribe(k,f) ignore(f)
#define app_message_register_inbox_received ignore
#define app_message_register_inbox_dropped ignore
#define app_message_register_outbox_failed ignore
#define app_message_open(a,b) APP_MSG_OK
#define connection_service_subscribe(x) ((void)0)
#define connection_service_peek_pebble_app_connection() 0
#define connection_service_unsubscribe() ((void)0)
#define app_event_loop() ((void)0)
#define app_message_deregister_callbacks() ((void)0)
#define window_destroy ignore
