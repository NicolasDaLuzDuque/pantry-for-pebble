// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
enum { READ_ONLY, EDIT_CART=2 };
/* Match ACCESS_MAX_MS in PKJS; setup still expires separately. */
enum { ACCESS_MAX_SECONDS = 4 * 60 * 60 };
enum { GUARD_MS = 550, HOLD_MS = 650, FEEDBACK_MS = 2500 };
static struct {
  const char *held;
  bool armed, debounce;
  const char *request;
  uint32_t seq;
  char state[16];
  bool menu, asking, read_request, edit, exit, route, direct, pick, shared, shared_offer;
  char permission[33];
  int line;
  bool collected;
  char token[49], undo[54], label[9], offer[54];
} ui;
static char confirmation[58];
static void dismiss(void) { confirmation[0] = 0; }
static void invalidate(void) {
  ui.asking=false;
  ui.route=ui.direct=ui.pick=ui.shared=ui.shared_offer=false;
  ui.permission[0]=0;
  ui.undo[0] = ui.token[0] = ui.label[0] = 0;
  ui.armed = ui.collected = false;
  dismiss();
}
static bool is(const char *state) { return !strcmp(ui.state,state); }
static uint32_t next_sequence(void) {
  if (++ui.seq > 2147483647) ui.seq = 1;
  return ui.seq;
}
static void begin(const char *op) {
  next_sequence();
  ui.read_request=ui.permission[0]!=0;
  ui.armed = ui.menu = false;
  dismiss();
  ui.request = op;
}
static void sync_now(void) { begin("sync"); invalidate(); }
static void reset_page(const char *state) {
  invalidate();
  ui.request = NULL;
  ui.menu = ui.edit = false;
  ui.offer[0]=0;
  strcpy(ui.state,state);
}
static bool confirm(const char *label, const char *event) {
  if (strlen(label)!=8 || strlen(event)!=32) return false;
  for (int i=0;i<8;i++) if (!strchr("0123456789ABCDEF",label[i])) return false;
  for (int i=0;i<32;i++) if (!strchr("0123456789abcdef",event[i])) return false;
  reset_page("confirm");
  strcpy(ui.label,label);
  strcpy(ui.token,event);
  return true;
}
static bool prompting(void) { return is("confirm") || is("confirmCart"); }
static bool approved(void) { return is("approved") || is("approvedCart"); }
static const char *approval_op(void) { return is("confirmCart") ? "approveCart" : "approve"; }
static bool snapshot(void);
static bool accept_page(uint32_t n,const char *state,int mode,uint32_t ttl) {
  bool edit = mode == EDIT_CART;
  if (!edit && mode!=READ_ONLY) return false;

  if (!ui.request || n != ui.seq || !*state || strlen(state) >= sizeof ui.state) return false;
  if (!strcmp(state,"approved") || !strcmp(state,"approvedCart")) {
    if (!prompting() || strcmp(ui.request,approval_op()) || mode != READ_ONLY ||
        is("confirmCart") != (!strcmp(state,"approvedCart"))) return false;
    ui.request = NULL;
    strcpy(ui.state,state);
    return true;
  }
  invalidate();
  ui.collected = (ui.edit && edit) && (!strcmp(ui.request,"check") || !strcmp(ui.request,"retryCheck"));
  ui.request = NULL;
  ui.edit = edit;
  strcpy(ui.state,state);
  if (snapshot() && (!ttl || ttl > ACCESS_MAX_SECONDS)) strcpy(ui.state,"expired");
  return true;
}
static bool cart(void) { return is("cart") || is("empty"); }
static bool snapshot(void) { return cart() || is("item") || is("clear") || is("done"); }
static bool details(const char *token, const char *name, bool buzz) {
  if (!ui.edit || !snapshot() || !*token || strlen(token) >= sizeof ui.token) return false;
  if (ui.edit) {
    if (strlen(token)!=32) return false;
    for (int i=0;i<32;i++) if (!strchr("0123456789abcdef",token[i])) return false;
  }
  strcpy(ui.token,token);
  if (!*name || strlen(name) > 48) return false;
  snprintf(ui.undo,sizeof ui.undo,"Undo %s",name);
  if (!buzz || !ui.collected || cart()) return false;
  snprintf(confirmation,sizeof confirmation,"Got %s",name);
  return true;
}
static bool eligible(void) { return ui.edit && !ui.shared_offer && ui.token[0] && ui.undo[0]; }
static bool menu_lead(void) { return ui.offer[0] || eligible() || ui.permission[0]; }
static bool menu_route(void) { return ui.route && ui.token[0] && !ui.offer[0]; }
static int menu_rows(void) {
  return (snapshot() ? 4 : 3) + menu_lead() + menu_route();
}
// Match the normal action positions with optional rows inserted before
// Cart review (Undo/Update) and after it (Switch store).
static int menu_action(int i) {
  if (!snapshot()) return i+1;
  i-=menu_lead();
  if (menu_route() && i>=1) return i==1 ? 4 : i-1;
  return i;
}
static const char *row(int i) {
  i=menu_action(i);
  if (i<0) return ui.permission[0] ? "Update sign-in" : ui.offer[0] ? ui.offer : ui.undo;
  static const char *labels[] = { "", "Refresh", "Disconnect", "Exit", "Switch store" };
  if (i) return labels[i];
  return cart() ? "Shopping list" : "Cart review";
}
static void toggle_menu(void) { ui.debounce=false; ui.menu=!ui.menu; ui.line=0; }
static void move_menu(bool down) { ui.line=(ui.line+(down?1:menu_rows()-1))%menu_rows(); }
static void press(const char *k) {
  if (ui.request) return;
  if (ui.asking) {
    if (!strcmp(k,"back")) ui.asking=false;
    // A legacy view-only login needs a deliberate, distinct button. A
    // reflexive Select to collect an item must never change saved consent.
    else if (!strcmp(k,"up") && !ui.debounce && ui.permission[0]) {
      ui.asking=false;
      ui.debounce=true;
      strcpy(ui.token,ui.permission);
      ui.permission[0]=0;
      begin("rememberShop");
    }
    return;
  }
  if (prompting() || approved()) {
    if (!strcmp(k,"back")) begin("cancel");
    else if (prompting() && !strcmp(k,"select")) { ui.debounce = true; begin(approval_op()); }
    return;
  }
  if (!strcmp(k,"back")) { toggle_menu(); return; }
  if (!strcmp(k,"select")) {
    ui.debounce = true;
    int action = menu_action(ui.line);
    if (ui.menu && action<0 && ui.permission[0]) { ui.menu=false; ui.asking=true; return; }
    if (!ui.menu && ui.edit && is("done")) begin("review");
    else if (!ui.menu) begin(ui.edit && ui.token[0] ?
      (is("item") ? "check" : is("cart") ? (ui.shared ? "returnPick" : "return") :
       ui.direct ? "switchNext" : ui.pick ? "stores" : "sync") : "sync");
    else if (action < 0) begin("undo");
    else if (action == 1) sync_now();
    else if (action == 4) begin("stores");
    else if (!action) begin(cart() ? "list" : "review");
    else { ui.exit = action == 3; begin("disconnect"); }
    return;
  }
  bool down = !strcmp(k,"down");
  if (ui.menu) move_menu(down);
  else if (is("item") || is("cart")) begin(down ? "next" : "prev");
}
static bool writing(void) {
  return ui.edit && ui.request && (!strcmp(ui.request,"check") || !strcmp(ui.request,"undo") ||
    !strcmp(ui.request,"return") || !strcmp(ui.request,"returnYes") || !strcmp(ui.request,"retryCheck"));
}
static const char *pending_name(const char *title) {
  if (!writing()) return NULL;
  // Undo is bound to the named menu action, not the current card.
  return !strcmp(ui.request,"undo") ? ui.undo + sizeof("Undo ") - 1 : title;
}
static bool stopping(void) {
  return ui.exit || (ui.request && (!strcmp(ui.request,"cancel") || !strcmp(ui.request,"disconnect")));
}
static bool matching_approval(const char *event) {
  bool approving = prompting() && ui.request && !strcmp(ui.request,approval_op());
  return (approving || approved()) && *event && !strcmp(event,ui.token);
}
static bool save_failure(const char *state, const char *event) {
  if (stopping() || (!is("approvedCart") && !is("confirmCart")) || !matching_approval(event)) return false;
  if (!strcmp(state,"savedInactive")) state="expired";
  static const char *const errors[]={"none","solo","auth","closed","expired","replaced","invalid",
    "offline","timeout","saveUnknown","noStorage","blocked"};
  for (unsigned i=0;i<sizeof errors/sizeof *errors;i++) if (!strcmp(state,errors[i])) {
    reset_page(errors[i]);
    return true;
  }
  return false;
}
static bool notice(const char *state, const char *event) {
  if (!strcmp(state,"setup") || !strcmp(state,"expired")) reset_page(state);
  else if (stopping() || (writing() && !strcmp(state,"ready"))) return false;
  else if (!strcmp(state,"linked")) {
    // A queued notification can arrive before the approval ack, after Back,
    // or during another preflight. Only the matching approval may start a read.
    if (!matching_approval(event)) return false;
    sync_now();
  }
  else if (!strcmp(state,"ready")) sync_now();
  else return false;
  return true;
}
// Only an eligible down edge may arm a release. Session replacement and
// connection events disarm without forgetting that a button is still held.
static void rearm(void) { ui.debounce = false; }
static bool key_down(const char *key) {
  if (ui.held) return false;
  ui.held = key;
  ui.armed = !ui.request && (!ui.debounce || strcmp(key,"select"));
  return ui.armed;
}
static bool key_up(const char *key) {
  if (!ui.held || strcmp(ui.held,key)) return false;
  ui.held = NULL;
  if (!ui.armed || ui.request) return false;
  ui.armed = false;
  press(key);
  return true;
}
static void consume_hold(void) {
  ui.armed = false;
}