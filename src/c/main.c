// SPDX-License-Identifier: GPL-3.0-only
#include <pebble.h>
#include "control.h"

static Window *window;
static Layer *layer;
static bool painted, shortcut_painted, held_in_queue, held_before_shortcut;
// Positive = discarded write count; a lost refresh has no pending names.
enum { LOST_REFRESH = -1, LOST_SWITCH = -2 };
static int lost_count;
static uint32_t sync_sent, view_sent, launch_sent;
static char sync_focus[58];
static void send_request(void *ctx);
static AppTimer *timer, *expiry, *feedback_timer, *hold_timer, *guard_timer;
static AppTimer *idle_timer;
static bool linked, idle_refresh;
static struct { char store[41], group[41], title[49], qty[41], progress[41]; } card;
#include "aisle.h"

// Freeze the newest addition for the menu's Undo row. The displayed
// label isn't authority, and may match an earlier confirmed pick.
static struct {
  enum { CLOSED, ASK, DEFER, UNDOING } phase;
  Row target;
  char action[49];
  bool uncertain;
} undo_pick;
static void guard_select(void);

enum { AISLE_TOP = 22, HEADING_HEIGHT = 22, AISLE_BOTTOM = 188 };
typedef struct {
  int ids[3], y[3], count, height;
  bool heading[3];
} AisleView;
static AisleView aisle_view(void) {
  AisleView view={0};
  view.count=visible(view.ids);
  int headings=0;
  for (int i=0;i<view.count;i++) {
    view.heading[i]=!i || !same_run(view.ids[i-1],view.ids[i]);
    headings+=view.heading[i];
  }
  // Keep the row size for a given layout even if fewer than three rows remain.
  view.height=(AISLE_BOTTOM-AISLE_TOP-HEADING_HEIGHT*headings)/3;
  int y=AISLE_TOP;
  for (int i=0;i<view.count;i++) {
    if (view.heading[i]) y+=HEADING_HEIGHT;
    view.y[i]=y;
    y+=view.height;
  }
  return view;
}

// Positions change synchronously; the short animation is presentation only.
enum { SLIDE_STEPS = 5, SLIDE_MS = 24 };
static struct {
  AppTimer *timer;
  AisleView before,after;
  int from,to,phase,direction,scroll;
  bool mixed,paged;
} slide;
// Old paging rows are only used to verify continuity, then to paint the
// departing row if it isn't in the accepted cache. They never confer authority.
static Row page_rows[3];
static void settle(void) {
  if (slide.timer) app_timer_cancel(slide.timer);
  memset(&slide,0,sizeof slide);
}
static void frame(void *ctx) {
  slide.timer=NULL;
  slide.phase+=slide.direction;
  if (slide.phase==SLIDE_STEPS && slide.paged && slide.scroll && focus()!=slide.to) {
    // Finish the cache scroll first, then move its band to the retargeted
    // row without briefly painting the original destination as selected.
    slide.before=slide.after;
    slide.from=slide.to;
    slide.to=focus();
    slide.scroll=slide.phase=0;
    slide.timer=app_timer_register(SLIDE_MS,frame,NULL);
  } else if (slide.phase>0 && slide.phase<SLIDE_STEPS) {
    slide.timer=app_timer_register(SLIDE_MS,frame,NULL);
  }
  if (!slide.timer) settle();
  layer_mark_dirty(layer);
}
static int tween(int before,int after) {
  return (before*(SLIDE_STEPS-slide.phase)+after*slide.phase)/SLIDE_STEPS;
}
static int view_index(const AisleView *view,int id) {
  for (int i=0;i<view->count;i++) if (view->ids[i]==id) return i;
  return -1;
}
static void start_slide(int from,int to) {
  slide.from=from;
  slide.to=to;
  slide.direction=1;
  frame(NULL);
}
static void move_focus(int next,int step) {
  if (slide.timer) {
    if (slide.before.ids[0]<0 || slide.before.ids[slide.before.count-1]<0) {
      // The departing row is paint-only. Retarget either cached endpoint,
      // but keep scrolling into the already validated viewport.
      if (next==slide.from || next==slide.to) {
        aisle.pos=next;
        painted=false;
        return;
      }
    } else if (next==(slide.direction>0 ? slide.from : slide.to)) {
      // Reuse the current frame and retrace the same path without a jump.
      slide.direction=-slide.direction;
      const AisleView *target=slide.direction>0 ? &slide.after : &slide.before;
      aisle.top=target->ids[0];
      aisle.pos=next;
      painted=false;
      return;
    }
  }
  settle();
  AisleView before=aisle_view();
  int prev=focus(), from=view_index(&before,prev), to=view_index(&before,next);
  bool forward=step>0;
  bool scroll=to<0 && before.count==3 && (forward ? next>before.ids[2] : next<before.ids[0]);
  if (to<0) aisle.top=scroll ? (forward ? before.ids[1] : next) : -1;
  aisle.pos=next;
  if (to>=0 && from>=0 && to-from==step) {
    slide.before=slide.after=before;
  } else if (scroll && from==(forward ? 2 : 0)) {
    AisleView after=aisle_view();
    if (after.count==3 && (forward ? after.ids[0]==before.ids[1] && after.ids[1]==before.ids[2] && after.ids[2]==next :
        after.ids[1]==before.ids[0] && after.ids[2]==before.ids[1] && after.ids[0]==next)) {
      slide.before=before;
      slide.after=after;
      slide.scroll=step;
      slide.mixed=forward ? !same_run(before.ids[0],after.ids[2]) : !same_run(after.ids[0],before.ids[2]);
    }
  }
  painted=false;
  if (slide.before.count) start_slide(prev,next);
}
static void animate_page_step(AisleView before,int step) {
  int outgoing=step>0 ? 0 : 2;
  int start=step>0 ? focus()-2 : focus();
  if (start<0 || start+2>=aisle.count) return;
  for (int i=0;i<3;i++) {
    int expected=start+i-step;
    if (i==outgoing && (expected<0 || expected>=aisle.count)) {
      // If the ref actually survived elsewhere in the new cache, it moved.
      for (int j=0;j<aisle.count;j++) if (!strcmp(page_rows[i].ref,aisle.rows[j].ref)) return;
      before.ids[i]=-1;
    } else {
      int id=locate(&page_rows[i]);
      if (id!=expected) return;
      if (i && before.ids[i-1]>=0 && before.heading[i]!=!aisle.rows[id].join) return;
      before.ids[i]=id;
    }
  }
  aisle.top=start;
  slide.before=before;
  slide.after=aisle_view();
  slide.scroll=step;
  slide.paged=true;
  start_slide(before.ids[step>0 ? 2 : 0],focus());
}

static void line(GContext *ctx, int y, int h, const char *text, const char *font, GColor color) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(ctx, text, fonts_get_system_font(font), GRect(6,y,188,h),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}
static void band(GContext *ctx, int y, int h, GColor color) {
  graphics_context_set_fill_color(ctx, color);
  graphics_fill_rect(ctx, GRect(0,y,200,h), 0, GCornerNone);
}
static void cell(GContext *ctx, int x, int y, int w, int h, const char *s, const char *font, GColor color, bool right) {
  graphics_context_set_text_color(ctx,color);
  graphics_draw_text(ctx,s,fonts_get_system_font(font),GRect(x,y,w,h),GTextOverflowModeTrailingEllipsis,
                     right ? GTextAlignmentRight : GTextAlignmentLeft,NULL);
}
// Measure an unwrapped line: byte counts don't predict rendered widths.
static int text_width(const char *s, const char *font) {
  return graphics_text_layout_get_content_size(s,fonts_get_system_font(font),GRect(0,0,1200,48),
                                               GTextOverflowModeTrailingEllipsis,GTextAlignmentLeft).w;
}
static bool list_page(void) { return is("item") || is("cart"); }
static struct {
  char title[49], store[41], position[24], ref[33];
  bool open, current;
} store_pick;
static bool requested(const char *op) { return ui.request && !strcmp(ui.request,op); }
static bool return_prompt;
static bool sharing_request(void) {
  return requested("allowShared") || requested("sharedBack") || requested("returnPick") ||
    requested("returnBack") || requested("returnYes");
}
static bool switching(void) { return requested("switchStore") || requested("switchNext"); }
static bool store_request(void) {
  return requested("stores") || requested("storePrev") || requested("storeNext") ||
    requested("storeBack") || switching();
}
static bool paging(void) {
  return list_page() && ui.request && (!strcmp(ui.request,"next") || !strcmp(ui.request,"prev"));
}
static bool viewing(void) { return snapshot() && !ui.edit; }
static bool checking_access(void) {
  return ui.request && !strcmp(ui.request,"rememberShop");
}
static bool reading_aisle(void) {
  return viewing() && list_page() && card.title[0] && ui.request &&
         (!strcmp(ui.request,"sync") || checking_access());
}
static void view_help(GContext *ctx) {
  const char *font=FONT_KEY_GOTHIC_18_BOLD;
  band(ctx,188,40,GColorDarkGray);
  if (reading_aisle()) {
    line(ctx,186,22,checking_access() ? "Checking access..." : "Refreshing...",font,GColorYellow);
    line(ctx,205,22,"No cart changes",font,GColorWhite);
    return;
  }
  if (ui.permission[0]) {
    line(ctx,186,22,"Back: update sign-in",font,GColorYellow);
    line(ctx,205,22,"Select: refresh",font,GColorWhite);
    return;
  }
  // The wire carries no reason for a withheld action. Do not claim a
  // particular change or suggest that refreshing can renew permission.
  line(ctx,186,22,"Trip changed or locked",font,GColorYellow);
  line(ctx,205,22,"Check phone; reconnect",font,GColorWhite);
}
static const char *update_note, *update_detail;
static void draw_update(GContext *ctx) {
  const char *font=FONT_KEY_GOTHIC_18_BOLD;
  band(ctx,188,40,GColorYellow);
  line(ctx,186,22,update_note,font,GColorBlack);
  line(ctx,205,22,update_detail,font,GColorBlack);
}
static void draw_heading(GContext *ctx,int y,const char *label,bool view_only) {
  const char *font=FONT_KEY_GOTHIC_18_BOLD;
  int right=view_only ? 106 : 195;
  cell(ctx,5,y,right-5,HEADING_HEIGHT,label,font,GColorCyan,false);
  int x=13+text_width(label,font);
  if (x<right) {
    graphics_context_set_fill_color(ctx,GColorCyan);
    graphics_fill_rect(ctx,GRect(x,y+12,right-x,1),0,GCornerNone);
  }
}
static void draw_product(GContext *ctx,int y,int h,const Row *row,bool active) {
  const char *small=FONT_KEY_GOTHIC_18_BOLD, *font=FONT_KEY_GOTHIC_24_BOLD;
  const char *wrap_font=h<38 ? FONT_KEY_GOTHIC_14_BOLD : small;
  const int left=14, right=195;
  int qty_width=0, measured=0;
  if (row->qty[0]) {
    measured=text_width(row->qty,small);
    qty_width=measured>58 ? 60 : measured+2;
  }
  int name_width=right-left-(qty_width ? qty_width+4 : 0), box=32;
  if (text_width(row->title,font)>name_width) {
    bool wrap=text_width(row->title,small)>name_width;
    font=wrap ? wrap_font : small;
    box=wrap ? h-1 : 23;
  }
  cell(ctx,left,y+(h-box)/2,name_width,box,row->title,font,active ? GColorBlack : GColorWhite,false);
  if (qty_width) {
    bool wrap=measured>qty_width;
    box=wrap ? h-1 : 23;
    cell(ctx,right-qty_width,y+(h-box)/2,qty_width,box,row->qty,wrap ? wrap_font : small,
         active ? GColorDarkGreen : GColorWhite,true);
  }
}
// Positions just outside either endpoint extend that view's row rhythm.
static int scroll_y(const AisleView *view,int slot,bool edge_heading) {
  int gap=edge_heading ? HEADING_HEIGHT : 0;
  if (slot<0) return view->y[0]-view->height-gap;
  if (slot>=3) return view->y[2]+view->height+gap;
  return view->y[slot];
}
static const Row *scroll_row(int id) {
  return id>=0 ? &aisle.rows[id] : &page_rows[slide.scroll>0 ? 0 : 2];
}
static void draw_scroll(GContext *ctx) {
  const AisleView *a=&slide.before, *b=&slide.after;
  bool forward=slide.scroll>0;
  const AisleView *left=forward ? a : b, *right=forward ? b : a;
  int headings[4], starts[4], n=0;
  int height=tween(a->height,b->height);
  int bar=tween(a->y[forward ? 2 : 0],b->y[forward ? 2 : 0]);
  band(ctx,bar,height,GColorDarkGray);
  for (int i=0;i<4;i++) {
    int from=i-!forward, to=i-forward;
    int id=i<3 ? left->ids[i] : right->ids[2];
    int y=tween(scroll_y(a,from,forward ? right->heading[2] : left->heading[1]),
                scroll_y(b,to,forward ? left->heading[1] : right->heading[2]));
    if (i<3 ? left->heading[i] : right->heading[2]) {
      starts[n]=id;
      headings[n++]=y-HEADING_HEIGHT;
    }
    if (y<AISLE_BOTTOM && y+height>AISLE_TOP)
      draw_product(ctx,y,height,scroll_row(id),false);
  }
  // Pin the first visible run; the next heading pushes it out as it arrives.
  for (int i=0;i<n;i++) {
    int hy=headings[i]<AISLE_TOP ? AISLE_TOP : headings[i];
    if (i+1<n && hy>headings[i+1]-HEADING_HEIGHT) hy=headings[i+1]-HEADING_HEIGHT;
    if (hy+HEADING_HEIGHT<=AISLE_TOP || hy>=AISLE_BOTTOM) continue;
    band(ctx,hy,HEADING_HEIGHT,GColorBlack);
    draw_heading(ctx,hy,scroll_row(starts[i])->group,!ui.edit && hy<AISLE_TOP+HEADING_HEIGHT);
  }
}
static void draw_glide(GContext *ctx,const AisleView *view,int from,int to) {
  int first=from<to ? from : to, last=from<to ? to : from;
  int h=view->height;
  // Transfer a full product-height band without painting the heading gap.
  int split=tween(from==first ? 0 : h,to==first ? 0 : h);
  if (split<h) band(ctx,view->y[first]+split,h-split,GColorDarkGray);
  if (split>0) band(ctx,view->y[last],split,GColorDarkGray);
}
static void draw_aisle(GContext *ctx) {
  const char *small=FONT_KEY_GOTHIC_18_BOLD, *medium=FONT_KEY_GOTHIC_24_BOLD;
  AisleView view=aisle_view();
  int n=view.count, h=view.height, selected=view_index(&view,focus());
  bool moving=slide.timer!=NULL;
  int progress=slide.direction>0 ? slide.phase : SLIDE_STEPS-slide.phase;
  // With changing heading geometry the destination can remain partly masked
  // until the final frame. Do not arm Select early in these scrolls.
  if (moving && (slide.mixed || slide.paged || 2*progress<SLIDE_STEPS)) painted=false;
  if (slide.scroll) draw_scroll(ctx);
  else {
    if (moving) draw_glide(ctx,&view,view_index(&view,slide.from),view_index(&view,slide.to));
    for (int i=0;i<n;i++) {
      if (!moving && i==selected) band(ctx,view.y[i],h,GColorWhite);
      else if (!moving && !view.heading[i]) band(ctx,view.y[i],1,GColorDarkGray);
      // White text stays readable even when the dark bar bisects a glyph.
      draw_product(ctx,view.y[i],h,&aisle.rows[view.ids[i]],!moving && i==selected);
    }
    for (int i=1;i<n;i++) if (view.heading[i])
      draw_heading(ctx,view.y[i]-HEADING_HEIGHT,aisle.rows[view.ids[i]].group,false);
    draw_heading(ctx,AISLE_TOP,n ? aisle.rows[view.ids[0]].group : "Finishing...",!ui.edit || ui.shared);
  }
  band(ctx,0,AISLE_TOP,GColorBlack);
  band(ctx,AISLE_BOTTOM,228-AISLE_BOTTOM,GColorBlack);
  char position[32];
  if (is("cart")) snprintf(position,sizeof position,"Cart %lu/%lu",
    (unsigned long)((aisle.cart_start+focus())%aisle.total+1),(unsigned long)aisle.total);
  cell(ctx,5,0,94,22,is("cart") ? aisle.rows[focus()].store : card.store,small,GColorYellow,false);
  cell(ctx,100,0,95,22,is("cart") ? position : card.progress,small,GColorYellow,true);
  if (!n) line(ctx,93,66,"Waiting for cart...",medium,GColorWhite);
  if (!ui.edit) cell(ctx,107,AISLE_TOP,88,22,"View only",small,GColorWhite,true);
  if (ui.shared) cell(ctx,107,AISLE_TOP,88,22,"Shared",small,GColorYellow,true);
  if (waiting) {
    char banner[60], count[20];
    snprintf(banner,sizeof banner,is("cart") ? "Returning %s" : "Adding %s",pending_rows[waiting-1].title);
    snprintf(count,sizeof count,"%d pending%s",waiting,edge ? " - edge" : waiting==3 ? " - wait" : "");
    band(ctx,188,40,GColorYellow);
    line(ctx,186,22,confirmation[0] ? confirmation : banner,small,GColorBlack);
    line(ctx,205,22,count,small,GColorBlack);
    return;
  }
  if (update_note) { draw_update(ctx); return; }
  if (confirmation[0]) {
    band(ctx,188,40,GColorGreen);
    line(ctx,196,24,confirmation,small,GColorBlack);
    return;
  }
  if (viewing()) { view_help(ctx); return; }
  band(ctx,188,40,GColorDarkGray);
  const char *hint=!is("cart") ? "Select to add" :
                   aisle.rows[focus()].blocked ? "Cannot return" : "Select to return";
  line(ctx,196,24,hint,small,GColorWhite);
}
static const char *status(void) {
  if (writing()) return !strcmp(ui.request,"undo") ? "Undoing..." : "Adding...";
  if (ui.request) return "Loading...";
  if (lost_count==LOST_SWITCH) return "Verify store";
  if (is("solo")) return "Solo trip only";
  if (is("conflict")) return "Cart changed";
  if (is("unknown")) return "Verify cart";
  if (is("noLogin")) return "No saved login";
  if (is("setup")) return "Disconnected";
  if (is("saveUnknown")) return "Save uncertain";
  if (is("badSave")) return "Saved login invalid";
  if (is("noStorage")) return "Storage unavailable";
  if (is("unsupported")) return "Check Pantry version";
  if (is("stale")) return "Refresh needed";
  if (is("none")) return "No live trip";
  if (is("auth")) return "Access denied";
  if (is("closed")) return "Trip closed";
  if (is("replaced")) return "Trip changed";
  if (is("expired")) return "Session expired";
  if (is("invalid")) return "Invalid reply";
  if (is("offline")) return "Network error";
  if (is("lost")) return "Phone offline";
  if (is("timeout")) return "Timed out";
  if (is("blocked")) return "Request blocked";
  if (is("busy")) return "Phone busy";
  return "Refresh needed";
}
static void draw(Layer *self, GContext *ctx) {
  painted=true;
  shortcut_painted=false;
  const char *small = FONT_KEY_GOTHIC_18_BOLD, *medium = FONT_KEY_GOTHIC_24_BOLD;
  const char *large = FONT_KEY_GOTHIC_28_BOLD;
  band(ctx, 0, 228, GColorBlack);
  if (undo_pick.phase==DEFER || undo_pick.phase==UNDOING) {
    line(ctx,10,33,undo_pick.phase==DEFER ? "Undo requested" : "Undoing...",medium,GColorYellow);
    band(ctx,57,102,GColorWhite);
    line(ctx,62,93,undo_pick.target.title,medium,GColorBlack);
    line(ctx,179,42,undo_pick.phase==DEFER ? "Waiting for add" : "Waiting for cart",small,GColorYellow);
    return;
  }

  if (ui.asking) {
    line(ctx,2,34,"Update sign-in?",medium,GColorYellow);
    line(ctx,40,24,"This saved account",small,GColorWhite);
    line(ctx,66,23,"Add, return and undo",small,GColorWhite);
    line(ctx,90,22,"Switch planned stores",small,GColorWhite);
    line(ctx,114,23,"Now and on future trips",small,GColorYellow);
    line(ctx,138,22,"Shared trips ask again",small,GColorYellow);
    line(ctx,162,34,"Up: allow cart",medium,GColorCyan);
    line(ctx,198,24,"Back: view only",small,GColorWhite);
    return;
  }
  if (ui.shared_offer) {
    line(ctx,8,35,"Shared trip",medium,GColorYellow);
    line(ctx,60,24,"Cart and store changes",small,GColorWhite);
    line(ctx,88,24,"affect everyone",small,GColorWhite);
    line(ctx,150,34,ui.request ? "Checking access..." : "Up: allow shared",medium,GColorCyan);
    if (!ui.request) line(ctx,192,25,"Back: cancel",small,GColorWhite);
    return;
  }
  if (return_prompt && !writing()) {
    const Row *row=&aisle.rows[focus()];
    line(ctx,3,28,"Return to shared list?",small,GColorYellow);
    line(ctx,37,29,row->store,small,GColorWhite);
    band(ctx,69,101,GColorWhite);
    line(ctx,74,63,row->title,medium,GColorBlack);
    line(ctx,140,26,row->qty,small,GColorDarkGreen);
    line(ctx,174,25,ui.request ? "Canceling..." : "Select: return",small,GColorCyan);
    line(ctx,200,25,"Back: cancel",small,GColorWhite);
    return;
  }
  if (store_pick.open || store_request()) {
    line(ctx,2,30,"Switch store",medium,GColorYellow);
    if (store_pick.open) line(ctx,29,21,ui.shared ? "Shared active store" : "Active in Pantry",small,GColorYellow);
    line(ctx,49,35,requested("switchNext") ? card.group : store_pick.store,small,GColorWhite);
    if (store_pick.open) {
      band(ctx,85,77,GColorWhite);
      line(ctx,87,56,store_pick.title,strlen(store_pick.title)>28 ? small : medium,GColorBlack);
      line(ctx,140,21,store_pick.position,small,GColorDarkGreen);
    }
    if (ui.request) line(ctx,172,26,switching() ? "Updating Pantry..." : "Loading stores...",small,GColorYellow);
    else {
      line(ctx,166,23,store_pick.current ? "Current store" :
        ui.shared ? "Select: switch for all" : "Select: change Pantry",small,GColorCyan);
      line(ctx,187,20,"Up/Down: browse",small,GColorWhite);
      line(ctx,206,21,"Back: cancel",small,GColorWhite);
    }
    return;
  }
  if (!ui.request && (prompting() || approved())) {
    bool shopping = is("confirmCart") || is("approvedCart");
    line(ctx, 0, 22, shopping ? "Cart access" : "View only", small, GColorYellow);
    line(ctx, 21, 22, shopping ? "Add, return and undo" : "No cart changes", small, GColorWhite);
    if (shopping) line(ctx,42,22,"Switch planned stores",small,GColorWhite);
    line(ctx,65,30,prompting() ? "Compare code" : "Approved",medium,GColorWhite);
    band(ctx,97,42,GColorWhite);
    line(ctx,99,39,ui.label,large,GColorBlack);
    line(ctx,144,22,prompting() ? "Only if phone matches" : "Continue on phone",small,GColorWhite);
    if (prompting()) line(ctx,166,32,"Select: approve",medium,GColorCyan);
    line(ctx,200,24,"Back: cancel",small,GColorWhite);
    return;
  }
  if (ui.menu) {
    line(ctx, 2, 32, viewing() ? "View only" : "Pantry", medium, GColorYellow);
    int step=menu_rows()==6 ? 31 : 37;
    for (int i = 0; i < menu_rows(); i++) {
      int y = 38 + i * step;
      if (i == ui.line) band(ctx, y, step-1, GColorWhite);
      bool wide = strlen(row(i)) > 16;
      if (i && waiting) {
        cell(ctx,5,y+5,135,24,row(i),small,i==ui.line?GColorBlack:GColorWhite,false);
        cell(ctx,142,y+5,53,24,"Wait",small,i==ui.line?GColorDarkGreen:GColorYellow,true);
      } else if (!i && ui.offer[0] && undo_pick.target.qty[0]) {
        cell(ctx,5,y+5,128,24,row(i),small,i==ui.line?GColorBlack:GColorWhite,false);
        cell(ctx,135,y+5,60,24,undo_pick.target.qty,small,i==ui.line?GColorDarkGreen:GColorCyan,true);
      } else line(ctx, y+(wide ? 5 : 1), wide ? 23 : step-5, row(i), wide ? small : medium, i == ui.line ? GColorBlack : GColorWhite);
    }
    if (menu_rows()==4) line(ctx, 198, 24, "Back: return", small, GColorWhite);
    return;
  }
  if (stopped) {
    band(ctx,0,34,GColorRed);
    line(ctx,1,31,undo_pick.uncertain ? "Undo uncertain" : "Queue stopped",medium,GColorWhite);
    line(ctx,37,23,ui.request ? "Check cart on phone" : status(),small,GColorYellow);
    for (int i=0;i<stopped;i++) line(ctx,65+40*i,36,pending_rows[i].title,medium,GColorWhite);
    line(ctx,196,24,lost_count && timer ? "Checking cart..." : "Select: refresh",small,GColorCyan);
    return;
  }
  if (waiting || paging() || reading_aisle() || (idle_refresh && list_page())) { draw_aisle(ctx); return; }
  const char *pending = pending_name(card.title);
  if (pending) {
    line(ctx, 3, 24, "Cart", small, GColorYellow);
    line(ctx, 29, 39, status(), large, GColorCyan);
    band(ctx, 78, 123, GColorWhite);
    bool wide = strlen(pending) > 14;
    line(ctx, wide ? 83 : 110, wide ? 112 : 76, pending, wide ? medium : large, GColorBlack);
    return;
  }
  if ((ui.request && !idle_refresh) || !snapshot()) {
    bool setup = is("noLogin") && !ui.request;
    line(ctx, 6, 28, is("conflict") ? "View only" : "Pantry", small, GColorYellow);
    line(ctx, 39, 68, status(), strlen(status())>14 ? medium : large, GColorWhite);
    const char *help = setup ? "Open Pantry settings in the Pebble app" :
      is("setup") ? "Select: open trip" :
      is("noStorage") ? "Check Pebble app, then retry" :
      is("saveUnknown") ? "Reopen to check access" :
      is("badSave") ? "Forget in settings; sign in again" :
      is("unknown") ? "Check phone. Do not retry." :
      is("conflict") ? "Check phone; reconnect" :
      is("solo") ? "Use a solo trip" :
      is("replaced") ? "Select: reload trip" :
      is("none") || is("closed") ? "Start a trip on phone" :
      is("auth") || is("unsupported") ? "Check phone settings" : "Select: refresh";
    if (!ui.request) {
      if (lost_count==LOST_SWITCH) {
        line(ctx,110,24,"Check store on phone",small,GColorWhite);
        line(ctx,139,25,"Select: refresh",small,GColorCyan);
      } else line(ctx, 110, 63, help, medium, GColorWhite);
      line(ctx, 192, 26, "Back: menu", small, GColorCyan);
    }
    return;
  }
  if (list_page()) { draw_aisle(ctx); return; }
  char heading[64];
  snprintf(heading, sizeof heading, "%s", card.progress[0] ? card.progress : "Cart");
  if (viewing() || ui.shared) {
    cell(ctx,5,0,90,22,ui.shared ? "Shared" : "View only",small,GColorYellow,false);
    cell(ctx,100,0,95,22,heading,small,GColorYellow,true);
  } else line(ctx, 0, 23, heading, small, GColorYellow);
  line(ctx, 20, 32, card.store, medium, GColorWhite);
  band(ctx, 54, 144, GColorWhite);
  line(ctx,54,23,ui.direct ? (ui.shared ? "Switch for everyone to" : "Other store") : card.group,small,GColorDarkGreen);
  bool long_title = strlen(card.title) > 14;
  line(ctx, long_title ? 76 : 94, long_title ? 83 : 63, card.title, long_title ? medium : large, GColorBlack);
  line(ctx,ui.direct ? 158 : 161,ui.direct ? 40 : 33,ui.direct ? card.group : card.qty,
    ui.direct ? small : medium,GColorDarkGreen);
  if (update_note) { draw_update(ctx); return; }
  if (viewing()) { view_help(ctx); return; }
  if (confirmation[0]) {
    band(ctx,198,30,GColorGreen);
    line(ctx,200,23,confirmation,small,GColorBlack);
  } else {
    const char *hint = ui.direct ? "Select: switch store" : ui.pick ? "Select: choose store" : eligible() ? "Back: undo / menu" :
      ui.edit && is("item") ? "Select: collect   Back: menu" : "Select: refresh   Back: menu";
    line(ctx,200,23,hint,small,GColorWhite);
    shortcut_painted=ui.direct || ui.pick;
  }
}

static void cancel_idle(void) {
  if (idle_timer) app_timer_cancel(idle_timer);
  idle_timer=NULL;
}
static void reset_timers(void) {
  if (timer) app_timer_cancel(timer);
  if (expiry) app_timer_cancel(expiry);
  if (feedback_timer) app_timer_cancel(feedback_timer);
  timer = expiry = feedback_timer = NULL;
  cancel_idle();
  idle_refresh=false;
  update_note=NULL;
}
static void clear(void) {
  settle();
  painted=shortcut_painted=false; edge=false;
  reset_timers();
  store_pick.open=false;
  return_prompt=false;
  memset(&card, 0, sizeof card);
  layer_mark_dirty(layer);
}
static void stop(const char *state) {
  if (undo_pick.phase!=CLOSED && !waiting) {
    // The add succeeded. A replacement, failure or lost undo reply cannot
    // authorize any retry, even after the connection comes back.
    undo_pick.uncertain=undo_pick.phase==UNDOING;
    pending_rows[0]=undo_pick.target;
    stopped=1;
    state="unknown";
  }
  undo_pick.phase=CLOSED;
  if (waiting) { stopped=waiting; waiting=0; state="unknown"; }
  clear();
  reset_page(writing() ? "unknown" : state);
  if (ui.exit) window_stack_pop_all(false);
}
// Only a delivery failure schedules this read. Retain the warning and
// names, not the queue or its authority. One attempt per link event.
static void retry_read(void *ctx) {
  timer=NULL;
  // Don't pull a user away from Disconnect or Exit under their finger.
  if (!lost_count || ui.request || ui.menu) return;
  clear();
  sync_now();
  send_request(NULL);
}
static void schedule_read(void) {
  if (!ui.request && !timer) timer=app_timer_register(1200,retry_read,NULL);
  layer_mark_dirty(layer);
}
static void lost(const char *state,bool online) {
  if (idle_refresh) online=false; // No automatic watch retry after a silent idle failure.
  bool refresh=ui.request && !strcmp(ui.request,"sync");
  bool store=switching();
  bool retry=!lost_count && ui.edit && (refresh || store || waiting || writing() || undo_pick.phase!=CLOSED);
  if (ui.edit && list_page()) strcpy(sync_focus,aisle.rows[focus()].ref);
  if (retry && !refresh && !store && !waiting && undo_pick.phase==CLOSED) {
    // Ordinary named Undo, outside a pending-pick request.
    snprintf(pending_rows[0].title,sizeof pending_rows[0].title,"%.48s",ui.undo+sizeof("Undo ")-1);
    stopped=1;
    undo_pick.uncertain=true;
  }
  stop(state);
  if (retry) {
    lost_count=store ? LOST_SWITCH : refresh ? LOST_REFRESH : stopped;
    if (online) schedule_read();
  }
}
static void timeout(void *ctx) { timer = NULL; lost("timeout",true); }
static void expire(void *ctx) { expiry = NULL; stop("expired"); }
static uint32_t number(DictionaryIterator *it, uint32_t key) {
  Tuple *t = dict_find(it, key);
  if (!t || (t->type != TUPLE_UINT && t->type != TUPLE_INT)) return 0;
  if (t->length == 1) return t->value->uint8;
  if (t->length == 2) return t->value->uint16;
  return t->length == 4 ? t->value->uint32 : 0;
}
static const char *field(DictionaryIterator *it, uint32_t key) {
  Tuple *t = dict_find(it, key);
  if (!t || t->type != TUPLE_CSTRING || !t->length) return "";
  const char *bytes = (const char *)t->value;
  return bytes[t->length - 1] || strlen(bytes)+1 != (size_t)t->length ? "" : bytes;
}
// Only the first watch launch or an explicit open from a resting screen
// may reconnect a saved login. Link notices alone are not authorization.
static bool open_trip=true;
static void send_request(void *ctx) {
  timer = NULL;
  cancel_idle();
  if (waiting) remember_check();
  bool sync=!strcmp(ui.request,"sync");
  if (sync && !lost_count && ui.edit && list_page()) strcpy(sync_focus,aisle.rows[focus()].ref);
  bool launch=open_trip && sync && !lost_count && !sync_focus[0] && !prompting() && !approved();
  open_trip=false;
  DictionaryIterator *it;
  if (app_message_outbox_begin(&it) != APP_MSG_OK ||
      dict_write_cstring(it, MESSAGE_KEY_Op, launch ? "launch" : ui.request) != DICT_OK ||
      dict_write_uint32(it, MESSAGE_KEY_Seq, ui.seq) != DICT_OK ||
      (sync && lost_count && dict_write_cstring(it,MESSAGE_KEY_Token,"recover") != DICT_OK) ||
      (sync && sync_focus[0] && dict_write_cstring(it,MESSAGE_KEY_Ref,sync_focus) != DICT_OK) ||
      (ui.token[0] && dict_write_cstring(it,MESSAGE_KEY_Token,ui.token) != DICT_OK) ||
      (paging() && dict_write_cstring(it,MESSAGE_KEY_Ref,aisle.rows[focus()].ref) != DICT_OK) ||
      (requested("stores") && list_page() && dict_write_cstring(it,MESSAGE_KEY_Ref,aisle.rows[focus()].ref) != DICT_OK) ||
      ((requested("returnPick") || requested("returnBack")) && dict_write_cstring(it,MESSAGE_KEY_Ref,aisle.rows[focus()].ref) != DICT_OK) ||
      (store_pick.open && store_request() && dict_write_cstring(it,MESSAGE_KEY_Ref,store_pick.ref) != DICT_OK) ||
      (waiting && dict_write_cstring(it,MESSAGE_KEY_Ref,pending_rows[0].ref) != DICT_OK) ||
      app_message_outbox_send() != APP_MSG_OK) {
    lost("lost",true);
    return;
  }
  sync_focus[0]=0;
  sync_sent=sync ? ui.seq : 0;
  launch_sent=launch ? ui.seq : 0;
  view_sent=launch || ui.read_request ? ui.seq : 0;
  // Allow the phone's single extra 18s GET-only pass, not another write.
  timer = app_timer_register(writing() || switching() ? 29000 : (sync || checking_access()) ? 39000 : 4000, timeout, NULL);
  if (!timer) lost("lost",true);
}
static bool idle_ready(void) {
  return linked && expiry && ui.edit && snapshot() && !ui.request && !ui.menu && !ui.held && !store_pick.open &&
    !return_prompt && !ui.shared_offer &&
    !waiting && !stopped && !lost_count && undo_pick.phase==CLOSED;
}
static void refresh_idle(void *ctx) {
  idle_timer=NULL;
  if (!idle_ready()) return;
  // Use the ordinary authenticated sync with the current local focus.
  // The old view stays visible but cannot authorize a press during the read.
  sync_now();
  idle_refresh=true;
  open_trip=false;
  send_request(NULL);
}
static void arm_idle(void) {
  cancel_idle();
  if (idle_ready()) idle_timer=app_timer_register(60000,refresh_idle,NULL);
}
static void clear_feedback(void *ctx) {
  feedback_timer = NULL;
  // The timer changes the model before a new shortcut hint is on screen.
  shortcut_painted=false;
  update_note=NULL;
  dismiss();
  layer_mark_dirty(layer);
}
// Only called after the target's matching check acknowledgement. The normal
// one-use Undo action identifies that confirmed check on the phone.
static void send_pick_undo(void) {
  if (!eligible() || strcmp(ui.undo+sizeof("Undo ")-1,undo_pick.target.title)) {
    stop("unknown"); return;
  }
  strcpy(undo_pick.action,ui.token);
  undo_pick.phase=UNDOING;
  begin("undo");
  painted=false;
  reset_timers();
  layer_mark_dirty(layer);
  send_request(NULL);
}
// Discard the warning only on a validated snapshot or session teardown.
// A reply with the expected sequence alone proves neither.
static void finish_recovery(void) {
  lost_count=stopped=0;
  sync_focus[0]=0;
  undo_pick.uncertain=false;
  memset(pending_rows,0,sizeof pending_rows);
}
static bool session_ended(const char *state) {
  return !strcmp(state,"setup") || !strcmp(state,"expired") || !strcmp(state,"auth") ||
         !strcmp(state,"blocked") || !strcmp(state,"solo") || !strcmp(state,"replaced") || !strcmp(state,"closed");
}
// PKJS sends just State on reset/ready, plus Hint and Token for
// approvals. A partial reply without a usable Seq is not a replacement.
static bool exact_fields(DictionaryIterator *it,int count) {
  for (Tuple *t=dict_read_first(it);t;t=dict_read_next(it)) if (--count<0) return false;
  return count==0;
}
static bool action_key(const char *s) {
  return strlen(s)==32 && strspn(s,"0123456789abcdef")==32;
}
static void accept_store_choice(DictionaryIterator *it,uint32_t ttl) {
  const char *tag=field(it,MESSAGE_KEY_Route), *action=field(it,MESSAGE_KEY_Action), *ref=field(it,MESSAGE_KEY_Ref);
  const char *title=field(it,MESSAGE_KEY_Title), *store=field(it,MESSAGE_KEY_Store), *position=field(it,MESSAGE_KEY_Progress);
  const char *p=position;
  uint32_t pos,total;
  if (!(requested("stores") || requested("storeNext") || requested("storePrev")) || !expiry || !ui.edit ||
      !ui.route || waiting || lost_count || !ttl || ttl>ACCESS_MAX_SECONDS || !exact_fields(it,10+ui.shared) ||
      (ui.shared && strcmp(field(it,MESSAGE_KEY_Shared),"yes")) ||
      strcmp(field(it,MESSAGE_KEY_Hint),"EDIT") || (strcmp(tag,"choose") && strcmp(tag,"current")) ||
      !action_key(action) || !action_key(ref) || !strcmp(action,ui.token) ||
      (store_pick.open && !strcmp(ref,store_pick.ref)) ||
      !*title || strlen(title)>=sizeof store_pick.title || !*store || strlen(store)>=sizeof store_pick.store ||
      strlen(position)>=sizeof store_pick.position || !decimal(&p,&pos,'/') || !decimal(&p,&total,0) ||
      total<2 || !pos || pos>total) { stop("invalid"); return; }
  if (timer) app_timer_cancel(timer);
  timer=NULL;
  store_pick.open=true;
  store_pick.current=!strcmp(tag,"current");
  strcpy(store_pick.title,title);
  strcpy(store_pick.store,store);
  strcpy(store_pick.position,position);
  strcpy(store_pick.ref,ref);
  strcpy(ui.token,action);
  ui.request=NULL;
  ui.armed=painted=false;
  ui.debounce=true;
  guard_select();
  layer_mark_dirty(layer);
}
static void accept_return_choice(DictionaryIterator *it,uint32_t ttl) {
  const char *action=field(it,MESSAGE_KEY_Action);
  if (!requested("returnPick") || !ui.shared || !is("cart") || !expiry || waiting ||
      !ttl || ttl>ACCESS_MAX_SECONDS || !exact_fields(it,10) ||
      strcmp(field(it,MESSAGE_KEY_Hint),"EDIT") || strcmp(field(it,MESSAGE_KEY_Shared),"yes") ||
      !action_key(action) || !strcmp(action,ui.token)) { stop("invalid"); return; }
  const Row *row=&aisle.rows[focus()];
  if (row->blocked || strcmp(row->ref,field(it,MESSAGE_KEY_Ref)) || strcmp(row->title,field(it,MESSAGE_KEY_Title)) ||
      strcmp(row->qty,field(it,MESSAGE_KEY_Qty)) || strcmp(row->store,field(it,MESSAGE_KEY_Store))) {
    stop("invalid"); return;
  }
  if (timer) app_timer_cancel(timer);
  timer=NULL;
  return_prompt=true;
  strcpy(ui.token,action);
  ui.request=NULL;
  ui.armed=painted=false;
  ui.debounce=true;
  guard_select();
  layer_mark_dirty(layer);
}
static bool resting(void) {
  // A late ready after a completed launch failure would replace a useful
  // explanation with the result of an unrelated, unauthenticated sync.
  return !ui.request && (is("setup") || (view_sent && view_sent==ui.seq && !snapshot()));
}
static void receive(DictionaryIterator *it, void *ctx) {
  uint32_t seq = number(it, MESSAGE_KEY_Seq);
  const char *state = field(it, MESSAGE_KEY_State);
  if (!seq) {
    // Only an actual link event can initiate a read here, never a
    // malformed sequence or an authorization replacement.
    bool bare = exact_fields(it,1);
    bool ready = bare && !strcmp(state,"ready");
    if (ready && resting()) return;
    // A ready event can beat the 850 ms startup delay, or arrive while
    // the phone is already reading. Never orphan the matching reply.
    if (ready && ui.request && (ui.seq==sync_sent || checking_access())) return;
    if (ready && (writing() || switching() || (ui.edit && (waiting || undo_pick.phase!=CLOSED)))) {
      lost("lost",true);
      return;
    }
    if (waiting || undo_pick.phase!=CLOSED) { stop("unknown"); return; }
    bool recovering=lost_count || stopped || (ui.request && !strcmp(ui.request,"sync"));
    if (!strcmp(state,"confirm") || !strcmp(state,"confirmCart")) {
      // confirm validates both fields before changing ui. Do not discard
      // names, cancel the pending read or arm expiry for a bad prompt.
      if (stopping()) return;
      if (!exact_fields(it,3) || !confirm(field(it,MESSAGE_KEY_Hint),field(it,MESSAGE_KEY_Token))) {
        if (!recovering) stop("invalid");
        return;
      }
      finish_recovery();
      clear();
      if (!strcmp(state,"confirmCart")) strcpy(ui.state,"confirmCart");
      expiry = app_timer_register(120000,expire,NULL);
      if (!expiry) stop("expired");
      return;
    }
    if (!bare && recovering) return;
    if (!strcmp(state,"saveFailed")) {
      if (exact_fields(it,3) && save_failure(field(it,MESSAGE_KEY_Hint),field(it,MESSAGE_KEY_Token))) clear();
      return;
    }
    if (lost_count || stopped) {
      if (ready && lost_count) { schedule_read(); return; }
      if (!session_ended(state)) return;
      finish_recovery();
      if (session_ended(state)) { stop(state); return; }
    }
    if (!strcmp(state,"setup") || !strcmp(state,"expired")) sync_focus[0]=0;
    if (!notice(state,field(it,MESSAGE_KEY_Token))) return;
    clear();
    if (ui.exit) window_stack_pop_all(false);
    else if (ui.request) send_request(NULL);
    return;
  }
  const char *hint=field(it,MESSAGE_KEY_Hint);
  bool view=hint[0]=='V' && strlen(hint)==33 && strspn(hint+1,"0123456789abcdef")==32;
  bool remembered=!strcmp(hint,"SHOP");
  bool edit=remembered || !strcmp(hint,"EDIT");
  if (ui.request && seq==ui.seq && dict_find(it,MESSAGE_KEY_Hint) && !edit &&
      (!view || writing() || dict_find(it,MESSAGE_KEY_Action) || dict_find(it,MESSAGE_KEY_Undo) ||
       dict_find(it,MESSAGE_KEY_Buzz) || dict_find(it,MESSAGE_KEY_Ref))) { stop("invalid"); return; }
  uint32_t ttl = number(it,MESSAGE_KEY_Token);
  bool route=dict_find(it,MESSAGE_KEY_Route)!=NULL, shared=dict_find(it,MESSAGE_KEY_Shared)!=NULL;
  const char *route_tag=field(it,MESSAGE_KEY_Route), *shared_tag=field(it,MESSAGE_KEY_Shared);
  bool direct=route && !strcmp(route_tag,"direct"), pick=route && !strcmp(route_tag,"pick");
  bool shared_offer=shared && !strcmp(shared_tag,"ask");
  bool members_change=!strcmp(field(it,MESSAGE_KEY_Notice),"membersChanged");
  bool store_change=!strcmp(field(it,MESSAGE_KEY_Notice),"storeChanged");
  char cancel_ref[58]="";
  if (ui.request && seq==ui.seq) {
    // SHOP is a distinct, receipt-free response to an actual launch or
    // explicit opt-in. A refresh or one-trip approval cannot return it.
    bool saving=checking_access();
    if (open_trip && !strcmp(ui.request,"sync")) return;
    if (!strcmp(state,"stores")) { accept_store_choice(it,ttl); return; }
    if (!strcmp(state,"returnConfirm")) { accept_return_choice(it,ttl); return; }
    if (route && (!edit || !dict_find(it,MESSAGE_KEY_Title) ||
        (strcmp(route_tag,"yes") && (strcmp(state,"clear") || (!direct && !pick) ||
          (*field(it,MESSAGE_KEY_Group)!=0)!=direct)))) {
      stop("invalid"); return;
    }
    if ((shared && (!edit || !dict_find(it,MESSAGE_KEY_Title) ||
         (!shared_offer && (saving || strcmp(shared_tag,"yes"))))) ||
        (shared_offer && (dict_find(it,MESSAGE_KEY_Undo) || dict_find(it,MESSAGE_KEY_Buzz) || dict_find(it,MESSAGE_KEY_Ref) ||
          !(requested("sync") || (saving && remembered) ||
            (dict_find(it,MESSAGE_KEY_Notice) && (writing() || switching()))))) ||
        (dict_find(it,MESSAGE_KEY_Title) && (requested("sharedBack") || requested("returnPick") ||
          (ui.shared && !shared && !requested("sync"))))) { stop("invalid"); return; }
    if ((requested("allowShared") || requested("returnBack")) && dict_find(it,MESSAGE_KEY_Title)) {
      if (!shared || shared_offer || strcmp(state,ui.state) || dict_find(it,MESSAGE_KEY_Notice) ||
          dict_find(it,MESSAGE_KEY_Buzz) || dict_find(it,MESSAGE_KEY_Ref) ||
          !strcmp(ui.token,field(it,MESSAGE_KEY_Action)) || (dict_find(it,MESSAGE_KEY_Undo) &&
           (!ui.undo[0] || strcmp(ui.undo+sizeof("Undo ")-1,field(it,MESSAGE_KEY_Undo))))) { stop("invalid"); return; }
      if (requested("returnBack")) strcpy(cancel_ref,aisle.rows[focus()].ref);
    }
    if (store_request() && dict_find(it,MESSAGE_KEY_Title) &&
        (!route || (!switching() && !requested("storeBack")))) { stop("invalid"); return; }
    if (requested("storeBack") && route && (strcmp(state,ui.state) || dict_find(it,MESSAGE_KEY_Notice) ||
        dict_find(it,MESSAGE_KEY_Buzz) || dict_find(it,MESSAGE_KEY_Ref) ||
        !strcmp(ui.token,field(it,MESSAGE_KEY_Action)) || (dict_find(it,MESSAGE_KEY_Undo) &&
          (!ui.undo[0] || strcmp(ui.undo+sizeof("Undo ")-1,field(it,MESSAGE_KEY_Undo)))))) { stop("invalid"); return; }
    if (remembered) {
      bool item=!strcmp(state,"item"), done=!strcmp(state,"done");
      if ((!saving && launch_sent!=seq) || !ttl || ttl>ACCESS_MAX_SECONDS || !*field(it,MESSAGE_KEY_Store) ||
          !*field(it,MESSAGE_KEY_Progress) || !exact_fields(it,(item ? 11 : 7)+route+shared+direct+(!item && (route || shared_offer))) ||
          (item ? !dict_find(it,MESSAGE_KEY_Action) || !dict_find(it,MESSAGE_KEY_Qty) :
           ((!done && strcmp(state,"clear")) || (dict_find(it,MESSAGE_KEY_Action)!=NULL)!=(route || shared_offer) ||
            strcmp(field(it,MESSAGE_KEY_Title),done ? "All collected" : "Store clear")))) {
        stop("invalid"); return;
      }
    }
    if ((!remembered && (view_sent==seq || saving) && (edit || dict_find(it,MESSAGE_KEY_Action))) ||
        (saving && !strcmp(ui.token,field(it,MESSAGE_KEY_Action))) ||
        ((view_sent==seq || saving) && (dict_find(it,MESSAGE_KEY_Undo) || dict_find(it,MESSAGE_KEY_Ref) ||
          dict_find(it,MESSAGE_KEY_Buzz) || dict_find(it,MESSAGE_KEY_Notice)))) { stop("invalid"); return; }
  }
  if (switching() && seq==ui.seq && !dict_find(it,MESSAGE_KEY_Title) &&
      (!strcmp(state,"unknown") || !strcmp(state,"offline") || !strcmp(state,"timeout") || !strcmp(state,"stale"))) {
    lost("unknown",false); return;
  }
  if (writing() && seq==ui.seq && !dict_find(it,MESSAGE_KEY_Title) &&
      !dict_find(it,MESSAGE_KEY_Action) && !dict_find(it,MESSAGE_KEY_Buzz)) {
    // Do not turn definitive denials or validation failures into retries.
    bool transient=!strcmp(state,"unknown") || !strcmp(state,"offline") || !strcmp(state,"timeout");
    if (transient || !strcmp(state,"auth") || !strcmp(state,"invalid") || !strcmp(state,"expired") ||
        !strcmp(state,"blocked") || !strcmp(state,"solo") || !strcmp(state,"replaced") || !strcmp(state,"closed")) {
      if (transient) lost(state,false); // Wait for a new link event or manual refresh.
      else stop(state);
      reset_page(state);
      return;
    }
  }
  int discarded=0;
  bool recovering_store=lost_count==LOST_SWITCH && requested("sync");
  if (lost_count && ui.request && seq==ui.seq) {
    discarded=lost_count;
    if (session_ended(state)) { finish_recovery(); stop(state); return; }
    if (recovering_store && (!strcmp(state,"invalid") || !strcmp(state,"stale"))) {
      stop("unknown"); return;
    }
    if (!strcmp(state,"offline") || !strcmp(state,"timeout") || !strcmp(state,"unknown")) {
      stop(state); return;
    }
    const char *tag=field(it,MESSAGE_KEY_Notice);
    if ((recovering_store && (!route || !edit)) || !ttl || ttl>ACCESS_MAX_SECONDS ||
        dict_find(it,MESSAGE_KEY_Undo) || dict_find(it,MESSAGE_KEY_Buzz) ||
        dict_find(it,MESSAGE_KEY_Ref) ||
        (edit ? (strcmp(tag,"reconciled") && !(shared && members_change) &&
          (!route || (strcmp(tag,"storeChanged") && strcmp(tag,"switchUncertain")))) :
          (dict_find(it,MESSAGE_KEY_Hint) || dict_find(it,MESSAGE_KEY_Action) || dict_find(it,MESSAGE_KEY_Notice))) ||
        (strcmp(state,"item") && strcmp(state,"cart") && strcmp(state,"done") &&
         strcmp(state,"clear") && strcmp(state,"empty"))) { stop("invalid"); return; }
  }
  bool undoing=undo_pick.phase==UNDOING;
  bool idle=idle_refresh && seq==ui.seq, rejected=false, store_result=false;
  bool store_reply=(store_request() || sharing_request()) && seq==ui.seq;
  const char *note=NULL;
  const char *name=field(it,MESSAGE_KEY_Undo);
  if (idle && (dict_find(it,MESSAGE_KEY_Buzz) || dict_find(it,MESSAGE_KEY_Ref))) { stop("invalid"); return; }
  if (dict_find(it,MESSAGE_KEY_Notice) && ui.request && seq==ui.seq) {
    const char *tag=field(it,MESSAGE_KEY_Notice);
    bool sync=!strcmp(ui.request,"sync");
    if (sync && !strcmp(tag,"changed")) note="Trip updated";
    if (shared && (sync || writing()) && members_change) note="Shoppers changed";
    if (sync && !strcmp(tag,"online")) note="Back online";
    if (writing() && !strcmp(tag,"unsent")) note="Changed: not sent";
    if (writing() && !strcmp(tag,"skipped")) note="Not sent";
    if (writing() && !strcmp(tag,"rejected")) { note="Change rejected"; rejected=true; }
    if ((writing() || sync) && !strcmp(tag,"reconciled")) note="Cart rechecked";
    if (route && (sync || switching() || writing())) {
      const char *store_note=NULL;
      if ((sync || writing()) && store_change) store_note="Store changed";
      if (switching() && !strcmp(tag,"switched")) store_note="Store switched";
      if (switching() && !strcmp(tag,"switchRejected")) store_note="Switch rejected";
      if ((sync || switching()) && !strcmp(tag,"switchUncertain")) store_note="Store rechecked";
      // PKJS may already have settled the switch before its final page
      // was lost. This is still store recovery, never a new receipt.
      if (recovering_store && (!strcmp(tag,"reconciled") || store_change || members_change)) store_note="Store rechecked";
      if (store_note) { note=store_note; store_result=true; }
    }
    // A definite refusal may carry the old, confirmed Undo with a fresh
    // action. No notice can grant or rename an Undo or carry a receipt.
    bool keeps_undo=rejected && ui.undo[0] && !strcmp(ui.undo+sizeof("Undo ")-1,name);
    if (!note || !edit || !ttl || ttl>ACCESS_MAX_SECONDS || (rejected && strcmp(state,ui.state)) ||
        (dict_find(it,MESSAGE_KEY_Undo) && !keeps_undo) ||
        dict_find(it,MESSAGE_KEY_Buzz) || dict_find(it,MESSAGE_KEY_Ref) ||
        (ui.token[0] && !strcmp(ui.token,field(it,MESSAGE_KEY_Action)))) { stop("invalid"); return; }
  }
  if (switching() && seq==ui.seq && dict_find(it,MESSAGE_KEY_Title) && !store_result) { stop("invalid"); return; }
  if (store_result && strcmp(state,"item") && strcmp(state,"clear") && strcmp(state,"done")) { stop("invalid"); return; }
  if (!note && undoing && seq==ui.seq && (edit!=ui.edit || strcmp(state,"item"))) {
    stop("unknown"); return;
  }
  bool returning=waiting && is("cart");
  if (waiting && seq==ui.seq && !store_change && !members_change && (edit!=ui.edit ||
      (returning ? (strcmp(state,"cart") && strcmp(state,"empty")) :
       (strcmp(state,"item") && strcmp(state,"done") && strcmp(state,"clear"))))) {
    stop("unknown"); return;
  }
  Row cursor;
  AisleView page_before={0};
  int page_step=0;
  uint32_t page_total=0,page_collected=0,cart_ordinal=0;
  if (seq==ui.seq && paging() && !waiting && edit==ui.edit && !strcmp(state,ui.state) &&
      (cart() || !strcmp(card.store,field(it,MESSAGE_KEY_Store)))) {
    page_step=!strcmp(ui.request,"next") ? 1 : -1;
    page_before=aisle_view();
    if (page_before.count!=3 || page_before.ids[page_step>0 ? 2 : 0]!=focus()) page_step=0;
    else {
      page_total=aisle.total;
      page_collected=aisle.collected;
      if (cart()) cart_ordinal=(aisle.cart_start+focus())%page_total+1;
      for (int i=0;i<3;i++) page_rows[i]=aisle.rows[page_before.ids[i]];
    }
  }
  bool keep=waiting && waiting<aisle.count;
  bool preserve=keep || undo_pick.phase==ASK;
  bool armed=preserve && ui.held && ui.armed;
  bool shown=preserve && painted;
  char first_ref[58]="";
  if (keep) {
    cursor=aisle.rows[focus()];
    if (aisle.top>=0) strcpy(first_ref,aisle.rows[aisle.top].ref);
  }
  if (!accept_page(seq,state,edit ? EDIT_CART : READ_ONLY,ttl)) return;
  // Idle refresh and store operations do not renew the watch's grant timer.
  AppTimer *lease=(idle || store_reply) && snapshot() && ui.edit ? expiry : NULL;
  if (lease) expiry=NULL;
  clear();
  expiry=lease;
  if (ui.exit) { window_stack_pop_all(false); return; }
  if (approved()) {
    expiry = app_timer_register(120000,expire,NULL);
    if (!expiry) stop("expired");
    return;
  }
  if (!snapshot()) { if (waiting || undoing || note) stop("unknown"); return; }
  if (view) {
    strcpy(ui.permission,hint+1);
    // Only an older saved login issues V on launch. A dismissed offer
    // stays dismissed on refresh and browsing, not on a new launch.
    if (seq==launch_sent) {
      ui.asking=true;
      ui.debounce=true;
      guard_select();
    }
  }
  if (!expiry) expiry = app_timer_register(ttl * 1000, expire, NULL);
  if (!expiry) { stop("expired"); return; }
  snprintf(card.store,sizeof card.store,"%s",field(it,MESSAGE_KEY_Store));
  snprintf(card.group,sizeof card.group,"%s",field(it,MESSAGE_KEY_Group));
  snprintf(card.title,sizeof card.title,"%s",field(it,MESSAGE_KEY_Title));
  snprintf(card.qty,sizeof card.qty,"%s",field(it,MESSAGE_KEY_Qty));
  snprintf(card.progress,sizeof card.progress,"%s",field(it,MESSAGE_KEY_Progress));
  if (!card.title[0] || (list_page() && !parse_rows(field(it,MESSAGE_KEY_Rows)))) { stop("invalid"); return; }
  bool buzz=number(it,MESSAGE_KEY_Buzz)==1;
  bool verified=details(field(it,edit ? MESSAGE_KEY_Action : MESSAGE_KEY_Token),name,buzz);
  if ((route || shared_offer) && !ui.token[0]) { stop("invalid"); return; }
  if (cancel_ref[0] && (!list_page() || strcmp(cancel_ref,aisle.rows[aisle.pos].ref))) { stop("invalid"); return; }
  ui.route=route;ui.direct=direct;ui.pick=pick;ui.shared=shared;ui.shared_offer=shared_offer;
  if (shared_offer || direct || pick || cancel_ref[0]) { ui.debounce=true; guard_select(); }
  if (note || discarded) {
    // This is a new view, never a receipt. A release or queued operation
    // from the old view cannot be carried across this boundary.
    if (list_page()) {
      const char *prior=store_change || members_change ? NULL : waiting ? pending_rows[0].ref : undoing ? undo_pick.target.ref : NULL;
      if ((edit && !ui.token[0]) || !card.store[0] ||
          (prior && strncmp(prior,aisle.rows[aisle.pos].ref,strlen(prior)-8))) {
        stop("invalid"); return;
      }
      if (rejected && waiting && (locate(&pending_rows[0])!=aisle.pos || aisle.total!=sent.remaining ||
          aisle.collected!=sent.collected || (!cart() && strcmp(sent.store,card.store)))) { stop("invalid"); return; }
      if (keep && !rejected) for (int i=0;i<aisle.count;i++) {
        if (!strcmp(aisle.rows[i].ref,cursor.ref)) aisle.pos=i;
      }
    } else if (dict_find(it,MESSAGE_KEY_Rows) || (dict_find(it,MESSAGE_KEY_Action) && !route && !shared_offer &&
               !(rejected && !is("empty") && eligible())) ||
               strcmp(card.title,is("empty") ? "Cart empty" : is("done") ? "All collected" : "Store clear") ||
               (!is("empty") && (!card.store[0] || !progress(0)))) { stop("invalid"); return; }
    if (discarded) finish_recovery();
    update_note=idle ? NULL : note;
    update_detail=waiting>1 || discarded>1 ? "Queue cleared" : undo_pick.phase!=CLOSED ? "Check cart on phone" : "Check the list";
    waiting=stopped=0;
    undo_pick.phase=CLOSED;
    ui.menu=false;ui.offer[0]=0;
    ui.armed=ui.collected=false;
    if (!idle) {
      ui.debounce=true;
      guard_select();
      if (note) feedback_timer=app_timer_register(4000,clear_feedback,NULL);
    }
    arm_idle();
    return;
  }
  if (undoing) {
    // A normal undo returns a new list window, not a check/return receipt.
    if (!ui.token[0] || !strcmp(ui.token,undo_pick.action) || !strcmp(ui.token,sent.action) ||
        dict_find(it,MESSAGE_KEY_Ref) || dict_find(it,MESSAGE_KEY_Undo) || dict_find(it,MESSAGE_KEY_Buzz) ||
        locate(&undo_pick.target)!=aisle.pos || strcmp(sent.store,card.store) ||
        aisle.total!=sent.remaining || aisle.collected!=sent.collected) {
      stop("unknown"); return;
    }
    undo_pick.phase=CLOSED;
    ui.debounce=true;
    guard_select();
    snprintf(confirmation,sizeof confirmation,"Undone %s",undo_pick.target.title);
    feedback_timer=app_timer_register(FEEDBACK_MS,clear_feedback,NULL);
    if (!feedback_timer) dismiss();
    arm_idle();
    return;
  }
  if (returning) verified=buzz && cart() && ui.token[0] && (!*name || eligible());
  if (waiting && (!verified || !reconciled(field(it,MESSAGE_KEY_Ref),name))) { stop("unknown"); return; }
  if (waiting==1 && undo_pick.phase!=CLOSED) {
    if (strcmp(undo_pick.target.ref,pending_rows[0].ref) ||
        (!is("item") && (dict_find(it,MESSAGE_KEY_Rows) ||
         strcmp(card.title,is("done") ? "All collected" : "Store clear")))) {
      stop("unknown"); return;
    }
  }
  if (returning) snprintf(confirmation,sizeof confirmation,"Returned %s",pending_rows[0].title);
  if (keep) {
    int restored=locate(&cursor);
    if (restored<0) { stop("unknown"); return; }
    aisle.pos=restored;
    for (int i=0;i<aisle.count;i++) if (!strcmp(first_ref,aisle.rows[i].ref)) aisle.top=i;
  }
  if (preserve) {
    // Same visible identity or the same frozen menu row, never a new page's arm.
    painted=shown && !(ui.menu && waiting==1 && ui.line);
    ui.armed=armed;
  }
  if (verified) {
    if (waiting) {
      for (int i=1;i<waiting;i++) pending_rows[i-1]=pending_rows[i];
      waiting--;
    }
    if (waiting) {
      vibes_short_pulse();
      // Only an armed press on the exact unsent tail reserves it for
      // local cancellation. Menu navigation and Back never drive a write.
      if (waiting==1 && undo_pick.phase==ASK && !ui.line && armed && !strcmp(ui.held,"select")) return;
      begin(returning ? "return" : "check");
      if (undo_pick.phase==ASK) ui.menu=true;
      ui.armed=armed;
      reset_timers();
      send_request(NULL);
      return;
    }
    if (undo_pick.phase==DEFER) { send_pick_undo(); return; }
    vibes_short_pulse();
    feedback_timer = app_timer_register(FEEDBACK_MS,clear_feedback,NULL);
    if (!feedback_timer) dismiss();
  }
  if (edit && (list_page() || *field(it,MESSAGE_KEY_Undo)) && !ui.token[0]) stop("invalid");
  else if (page_step && aisle.total==page_total && aisle.collected==page_collected &&
           (!cart() || (page_step>0 ? cart_ordinal<page_total : cart_ordinal>1))) {
    if (cart() && (aisle.cart_start+focus())%page_total+1!=cart_ordinal+page_step) return;
    animate_page_step(page_before,page_step);
  }
  arm_idle();
}
static void out_failed(DictionaryIterator *it, AppMessageResult reason, void *ctx) {
  if (ui.request && number(it, MESSAGE_KEY_Seq) == ui.seq) lost("lost",true);
}
static void dropped(AppMessageResult reason, void *ctx) {
  // An inbox drop has no sequence. It cannot identify a failed read.
  // Leave the existing delay/deadline alone; out_failed is correlated.
  if (lost_count || (ui.request && !strcmp(ui.request,"sync"))) return;
  lost("lost",true);
}
static void connection(bool online) {
  linked=online;
  if (resting()) return;
  if (!online) { lost("lost",false); return; }
  if (lost_count) { schedule_read(); return; }
  if (ui.request && (!strcmp(ui.request,"sync") || checking_access())) return;
  if (stopping() || writing() || switching() || waiting || stopped || undo_pick.phase!=CLOSED) return;
  clear();
  sync_now();
  // Wait briefly for PKJS ready. If its announcement is missed, sync anyway.
  timer = app_timer_register(850,send_request,NULL);
  if (!timer) stop("lost");
}
static void dispatch(void) {
  settle();
  painted=false;
  if (!ui.request) { arm_idle(); layer_mark_dirty(layer); return; }
  if (!strcmp(ui.request,"sync") && !snapshot() && !lost_count && !stopped && !is("unknown")) open_trip=true;
  if (lost_count && strcmp(ui.request,"sync")) finish_recovery();
  if (!lost_count) { stopped=0; undo_pick.uncertain=false; }
  if (strcmp(ui.request,"sync")) sync_focus[0]=0;
  if (requested("check") || requested("return") || requested("returnYes")) enqueue_focus();
  if (reading_aisle() || store_request() || sharing_request()) {
    // Display only. The existing expiry still clears the list; ui.request
    // prevents input from being carried over to a newly authorized page.
    layer_mark_dirty(layer);
  } else if (waiting || writing()) {
    reset_timers(); // Keep the selected title until the matching reply or reset.
    layer_mark_dirty(layer);
  } else clear();
  send_request(NULL);
}
static void unlock(void *ctx) {
  guard_timer = NULL;
  rearm();
}
static void long_select(void *ctx) {
  hold_timer = NULL;
  if (held_in_queue) { ui.armed=false; return; }
  if (held_select()) dispatch();
}
static void down(ClickRecognizerRef ref, void *ctx) {
  const char *key = ctx;
  if (ui.held) return;
  cancel_idle();
  held_in_queue=waiting!=0;
  held_before_shortcut=!ui.menu && (ui.direct || ui.pick) && (!shortcut_painted || update_note || confirmation[0]);
  key_down(key);
  if (ui.shared_offer || return_prompt) {
    ui.armed=ui.armed && painted && expiry && !ui.debounce && !strcmp(key,ui.shared_offer ? "up" : "select");
    return;
  }
  if (store_pick.open || store_request()) {
    ui.armed=ui.armed && painted && store_pick.open && expiry && (strcmp(key,"select") || !store_pick.current);
    return;
  }
  if (ui.asking && ui.debounce) ui.armed=false;
  if (undo_pick.phase==DEFER || undo_pick.phase==UNDOING) { ui.armed=false; return; }
  if (ui.menu) {
    // A disabled action cannot become armed when the last add replies.
    ui.armed=painted && (strcmp(key,"select") || (!ui.debounce && !(waiting && ui.line)));
    return;
  }
  // The new page may be in memory but not on the screen yet. Remember
  // this down edge without letting its release act on an unseen row.
  if (!painted && !(slide.timer && strcmp(key,"select"))) { ui.armed=false; return; }
  if (strcmp(key,"select")) {
    if (waiting && waiting<aisle.count) ui.armed=true;
    return;
  }
  if (waiting) ui.armed = !ui.debounce && waiting<3 && waiting<aisle.count;
  if (ui.armed) {
    hold_timer = app_timer_register(HOLD_MS, long_select, NULL);
    if (!hold_timer) ui.armed=false;
  }
}
static void guard_select(void) {
  if (guard_timer) app_timer_cancel(guard_timer);
  guard_timer = app_timer_register(GUARD_MS, unlock, NULL);
}
static void answer_pick(bool confirm_pick) {
  ui.menu=false;ui.offer[0]=0;
  undo_pick.phase=CLOSED;
  painted=false;
  layer_mark_dirty(layer);
  if (!confirm_pick) {
    // Opening the menu allowed immediate Undo, not a second rapid add.
    ui.debounce=guard_timer!=NULL;
    return;
  }
  ui.debounce=true;
  guard_select();
  if (!waiting) { send_pick_undo(); return; }
  int index=locate(&undo_pick.target);
  if (index<0 || strcmp(pending_rows[waiting-1].ref,undo_pick.target.ref)) {
    stop("unknown"); return;
  }
  if (waiting==1 && ui.request) { undo_pick.phase=DEFER; return; }
  waiting--;
  snprintf(confirmation,sizeof confirmation,"Canceled %s",undo_pick.target.title);
  if (feedback_timer) app_timer_cancel(feedback_timer);
  feedback_timer=app_timer_register(FEEDBACK_MS,clear_feedback,NULL);
  if (!feedback_timer) dismiss();
  aisle.pos=index;
  edge=false;
}
static void release_key(const char *key) {
  bool select = !strcmp(key, "select");
  if (ui.shared_offer || return_prompt) {
    bool act=ui.armed && !ui.request && expiry;
    ui.held=NULL; ui.armed=false;
    if (act) { begin(ui.shared_offer ? "allowShared" : "returnYes"); dispatch(); }
    return;
  }
  if (store_pick.open) {
    bool act=ui.armed && !ui.request && expiry;
    ui.held=NULL; ui.armed=false;
    if (act) { begin(select ? "switchStore" : !strcmp(key,"down") ? "storeNext" : "storePrev"); dispatch(); }
    return;
  }
  if (ui.menu && !select) {
    if (ui.armed) {
      move_menu(!strcmp(key,"down"));
      painted=false;
      layer_mark_dirty(layer);
    }
    ui.held=NULL; ui.armed=false;
    return;
  }
  if (ui.menu && undo_pick.phase==ASK && !ui.line) {
    bool accept=ui.armed;
    ui.held=NULL; ui.armed=false;
    if (accept) answer_pick(true);
    return;
  }
  // All other rows use the ordinary menu dispatch once visibly enabled.
  if (ui.menu && waiting) ui.armed=false;
  bool leave_offer=ui.menu && ui.armed && undo_pick.phase==ASK;
  // Only short Select requires the shortcut to have been painted at down.
  // The earlier hold callback still owns named Undo.
  if (select && held_before_shortcut) ui.armed=false;
  if (select && !ui.menu && is("cart") && ui.edit && aisle.rows[focus()].blocked) ui.armed=false;
  if (!select && ui.armed && !ui.menu && !ui.asking && list_page() && (!ui.request || waiting)) {
    ui.held=NULL; ui.armed=false;
    int step=!strcmp(key,"down") ? 1 : -1, next=neighbor(step);
    edge=next<0;
    if (next<0 && !waiting) {
      settle();
      begin(step>0 ? "next" : "prev");
      send_request(NULL);
    } else if (next>=0 && next!=focus()) move_focus(next,step);
    layer_mark_dirty(layer);
    return;
  }
  if (select && hold_timer) {
    app_timer_cancel(hold_timer);
    hold_timer = NULL;
  }
  bool enqueue=waiting && ui.armed && select;
  bool acted = key_up(key);
  // Resolve the visible menu row before removing the frozen offer. Only
  // then may Switch store reappear and shift the following row indices.
  if (leave_offer) { undo_pick.phase=CLOSED; ui.offer[0]=0; }
  if (enqueue) {
    settle();
    dismiss();
    ui.armed=false; ui.debounce=true;
    enqueue_focus();
    painted=false;
    layer_mark_dirty(layer);
  }
  // The SDK timer starts on release, not on a wall-clock second boundary.
  if ((select || (acted && checking_access())) && ui.debounce) guard_select();
  if (acted) dispatch();
}
static void up(ClickRecognizerRef ref, void *ctx) {
  if (!ui.held || strcmp(ui.held,ctx)) return;
  release_key(ctx);
  arm_idle();
}
static void back(ClickRecognizerRef ref, void *ctx) {
  // Back is the SDK exception: raw subscriptions are not supported.
  if (ui.held) return;
  if (requested("stores") || requested("storeNext") || requested("storePrev") || requested("returnPick")) {
    // The in-flight choice has no write authority. Supersede its Seq and
    // refresh without sending a destination, even if its reply arrives late.
    AppTimer *lease=expiry;
    expiry=NULL;
    clear();
    expiry=lease;
    sync_now();
    send_request(NULL);
    return;
  }
  if (ui.shared_offer || return_prompt) {
    if (!ui.request && painted && expiry) { begin(ui.shared_offer ? "sharedBack" : "returnBack"); dispatch(); }
    return;
  }
  if (store_pick.open) {
    if (!ui.request) { begin("storeBack"); dispatch(); }
    return;
  }
  if (undo_pick.phase==ASK) { answer_pick(false); arm_idle(); return; }
  if (undo_pick.phase!=CLOSED) return;
  if (waiting && is("item")) {
    settle();
    undo_pick.target=pending_rows[waiting-1];
    undo_pick.phase=ASK;
    snprintf(ui.offer,sizeof ui.offer,"Undo %s",undo_pick.target.title);
    toggle_menu();
    painted=false;
    layer_mark_dirty(layer);
    return;
  }
  if (ui.request) return;
  press("back");
  dispatch();
}
static void clicks(void *ctx) {
  window_raw_click_subscribe(BUTTON_ID_UP, down, up, "up");
  window_raw_click_subscribe(BUTTON_ID_DOWN, down, up, "down");
  window_raw_click_subscribe(BUTTON_ID_SELECT, down, up, "select");
  window_single_click_subscribe(BUTTON_ID_BACK, back);
}
int main(void) {
  // Avoid starting every launch at Seq 1 while earlier replies may still
  // be in transit. This is only correlation, never proof of authority.
  time_t seconds;
  uint16_t ms=time_ms(&seconds,NULL);
  ui.seq=((uint32_t)seconds*1000u+ms)&0x7fffffffu;
  window = window_create();
  layer = window_get_root_layer(window);
  layer_set_update_proc(layer, draw);
  window_set_click_config_provider(window, clicks);
  window_stack_push(window, false);
  app_message_register_inbox_received(receive);
  app_message_register_inbox_dropped(dropped);
  app_message_register_outbox_failed(out_failed);
  if (app_message_open(2048, 192) == APP_MSG_OK) {
    connection_service_subscribe((ConnectionHandlers){.pebble_app_connection_handler = connection});
    connection(connection_service_peek_pebble_app_connection());
  } else stop("lost");
  app_event_loop();
  connection_service_unsubscribe();
  if (hold_timer) app_timer_cancel(hold_timer);
  if (guard_timer) app_timer_cancel(guard_timer);
  clear();
  app_message_deregister_callbacks();
  window_destroy(window);
  return 0;
}