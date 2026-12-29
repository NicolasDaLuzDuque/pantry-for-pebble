#include <stdbool.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#define CHECK(x) do { if (!(x)) {fprintf(stderr,"FAIL %d: %s\n",__LINE__,#x);return 1;} } while(0)
#include "../src/c/control.h"


#define OP(k) (ui.request && !strcmp(ui.request,k))
int main(void) {
  sync_now(); CHECK(OP("sync"));
  CHECK(!accept_page(ui.seq+1,"item",EDIT_CART,500)); CHECK(OP("sync"));
  CHECK(accept_page(ui.seq,"setup",false,0)); CHECK(!ui.request && is("setup"));
  CHECK(!accept_page(ui.seq,"item",EDIT_CART,500)); CHECK(is("setup"));
  press("back"); CHECK(ui.menu && menu_rows()==3 && !strcmp(row(0),"Refresh") && !strcmp(row(2),"Exit"));
  press("select"); CHECK(OP("sync")); uint32_t seq = ui.seq;
  press("up"); press("back"); press("select"); CHECK(ui.seq == seq && OP("sync"));
  CHECK(accept_page(seq,"item",EDIT_CART,500)); CHECK(ui.edit);
  press("down"); CHECK(OP("next")); accept_page(ui.seq,"item",EDIT_CART,500);
  press("up"); CHECK(OP("prev")); accept_page(ui.seq,"item",EDIT_CART,500);
  press("select"); CHECK(OP("sync")); accept_page(ui.seq,"item",EDIT_CART,500);
  press("back"); CHECK(ui.menu && !strcmp(row(0),"Cart review"));
  press("select"); CHECK(OP("review")); accept_page(ui.seq,"cart",EDIT_CART,500);
  press("back"); CHECK(!strcmp(row(0),"Shopping list")); press("select"); CHECK(OP("list"));
  accept_page(ui.seq,"done",EDIT_CART,500);press("back");press("down");press("select");CHECK(OP("sync"));
  accept_page(ui.seq,"clear",EDIT_CART,500);press("back");press("down");press("down");press("select");CHECK(OP("disconnect"));
  accept_page(ui.seq,"setup",false,0); CHECK(!ui.edit);press("back");press("up");press("select");CHECK(ui.exit && OP("disconnect"));
  ui.exit = false; sync_now();
  CHECK(accept_page(ui.seq,"item",false,0));CHECK(is("expired"));
  sync_now(); CHECK(accept_page(ui.seq,"cart",false,14400)); CHECK(is("cart"));
  sync_now(); CHECK(accept_page(ui.seq,"cart",false,14401)); CHECK(is("expired"));
  sync_now(); CHECK(accept_page(ui.seq,"cart",false,42)); CHECK(is("cart"));
  press("down"); seq=ui.seq;reset_page("lost"); CHECK(!ui.request && !ui.edit && is("lost"));
  CHECK(!accept_page(seq,"item",false,32)); press("select"); CHECK(OP("sync"));
  reset_page("expired"); CHECK(!ui.request && is("expired"));
  sync_now();seq=ui.seq;CHECK(notice("ready",""));CHECK(OP("sync") && ui.seq!=seq);
  CHECK(!accept_page(seq,"item",EDIT_CART,500)); CHECK(accept_page(ui.seq,"none",false,0) && !ui.edit);
  CHECK(notice("setup",""));CHECK(is("setup") && !ui.edit && !ui.request);
  CHECK(!notice("linked","") && !ui.request);CHECK(notice("expired","") && is("expired") && !ui.request);
  CHECK(!notice("item",""));CHECK(notice("ready","") && OP("sync"));
  CHECK(accept_page(ui.seq,"item",EDIT_CART,500)); details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","",false);
  press("select"); CHECK(OP("check"));
  CHECK(accept_page(ui.seq,"item",EDIT_CART,500));CHECK(details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Lemons",true));
  CHECK(!strcmp(confirmation,"Got Lemons"));
  press("back");CHECK(!strcmp(row(0),"Undo Lemons") && !strcmp(row(1),"Cart review"));
  press("select"); CHECK(OP("undo"));
  CHECK(accept_page(ui.seq,"item",EDIT_CART,500));CHECK(!details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","",false));CHECK(!confirmation[0]);
  press("back");CHECK(!strcmp(row(0),"Cart review"));press("select");CHECK(OP("review"));
  CHECK(accept_page(ui.seq,"cart",EDIT_CART,500));CHECK(!details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Lemons",true));
  press("back");CHECK(!strcmp(row(0),"Undo Lemons") && !strcmp(row(1),"Shopping list"));
  press("down");press("down");press("select");CHECK(OP("sync"));
  CHECK(accept_page(ui.seq,"done",EDIT_CART,500));CHECK(!details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Oat milk",false));
  press("back");CHECK(!strcmp(row(0),"Undo Oat milk"));press("select");CHECK(OP("undo"));
  CHECK(accept_page(ui.seq,"item",false,30));CHECK(!details("fake","Not an action",true));
  press("select");CHECK(OP("sync"));
  accept_page(ui.seq,"item",EDIT_CART,500); details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","",false);rearm();
  CHECK(key_down("select")); CHECK(notice("ready",""));
  accept_page(ui.seq,"item",EDIT_CART,500); details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","",false);
  CHECK(!key_up("select") && !ui.request);
  CHECK(key_down("select") && key_up("select") && OP("check"));
  CHECK(!key_down("select")); accept_page(ui.seq,"item",EDIT_CART,500);details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Pears",true);
  CHECK(!key_up("select") && !ui.request);CHECK(!key_down("select"));rearm();CHECK(!key_up("select"));
  CHECK(key_down("select") && held_select() && OP("undo"));
  accept_page(ui.seq,"item",EDIT_CART,500); details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","",false);
  CHECK(!held_select() && !key_up("select") && !ui.request);
  rearm(); CHECK(key_down("select") && key_up("select") && OP("check"));
  accept_page(ui.seq,"done",EDIT_CART,500);details("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Oat milk",true);
  CHECK(!key_down("select") && !key_up("select"));
  press("back"); CHECK(key_down("select") && key_up("select") && OP("undo"));
  reset_page("setup");rearm();
  char ref[33], label[9];memset(ref,'b',32);ref[32]=0;memset(label,'A',8);label[8]=0;
  CHECK(!confirm("https://invalid",ref)); CHECK(!confirm(label,""));
  CHECK(key_down("select"));CHECK(confirm(label,ref) && is("confirm"));
  CHECK(!key_up("select") && !ui.request);press("down"); CHECK(!ui.request);
  press("back");CHECK(OP("cancel") && !strcmp(ui.token,ref));
  CHECK(accept_page(ui.seq,"setup",false,0));CHECK(!ui.token[0]);
  CHECK(confirm(label,ref));CHECK(key_down("select") && key_up("select"));
  CHECK(OP("approve") && !strcmp(ui.token,ref));
  CHECK(accept_page(ui.seq,"approved",false,0));CHECK(is("approved"));
  press("select");CHECK(!ui.request);press("back");CHECK(OP("cancel") && !strcmp(ui.token,ref));
  CHECK(notice("expired","") && !ui.token[0]);
  CHECK(confirm(label,ref));press("select");seq=ui.seq;CHECK(notice("linked",ref) && OP("sync"));
  CHECK(!accept_page(seq,"approved",false,0));CHECK(!ui.token[0]);
  CHECK(accept_page(ui.seq,"item",false,600));press("select");CHECK(OP("sync"));
  reset_page("setup");CHECK(confirm(label,ref));press("select");
  CHECK(accept_page(ui.seq,"approved",false,0));press("back");seq=ui.seq;
  CHECK(!notice("linked",ref) && OP("cancel") && ui.seq==seq && !strcmp(ui.token,ref));
  CHECK(!notice("ready","") && OP("cancel") && ui.seq==seq);
  CHECK(accept_page(seq,"setup",false,0));CHECK(!notice("linked",ref) && !ui.request && is("setup"));
  char newer[33];memset(newer,'e',32);newer[32]=0;
  CHECK(confirm(label,newer));press("select");CHECK(accept_page(ui.seq,"approved",false,0));
  CHECK(!notice("linked",ref) && is("approved") && !ui.request && !strcmp(ui.token,newer));
  CHECK(notice("linked",newer) && OP("sync"));seq=ui.seq;
  CHECK(!notice("linked",newer) && ui.seq==seq);
  CHECK(accept_page(seq,"item",false,30));
  for (int exiting=0;exiting<2;exiting++) {
    press("back");press("up");if (!exiting) press("up");press("select");seq=ui.seq;
    CHECK(OP("disconnect") && ui.exit==exiting);
    CHECK(!notice("ready","") && !notice("linked",ref) && OP("disconnect") && ui.seq==seq);
    CHECK(accept_page(seq,"setup",false,0));CHECK(!notice("linked",ref) && !ui.request);
  }
  ui.exit=false;
  reset_page("confirmCart");
  press("select"); CHECK(OP("approveCart"));
  CHECK(!accept_page(ui.seq,"approved",false,0));
  CHECK(accept_page(ui.seq,"approvedCart",false,0) && is("approvedCart"));
  press("back"); CHECK(OP("cancel")); CHECK(!notice("linked",ref));
  CHECK(accept_page(ui.seq,"setup",false,0));
  // Only 0 (read) and 2 (edit) are supported.
  sync_now();CHECK(accept_page(ui.seq,"item",2,600));
  CHECK(ui.edit); CHECK(!details("bad","",false));press("select");CHECK(OP("sync"));
  CHECK(accept_page(ui.seq,"item",2,598));CHECK(!details(ref,"",false));
  rearm(); CHECK(key_down("select") && key_up("select")); CHECK(OP("check"));
  CHECK(!strcmp(pending_name("Pears"),"Pears") && !confirmation[0]);
  CHECK(!accept_page(ui.seq-1,"item",EDIT_CART,590) && !strcmp(pending_name("Pears"),"Pears"));
  CHECK(!key_down("select"));CHECK(accept_page(ui.seq,"item",2,591));
  CHECK(details(newer,"Pears",true)); CHECK(!strcmp(confirmation,"Got Pears"));
  rearm();CHECK(!key_up("select") && !ui.request); CHECK(eligible());
  press("back");CHECK(!strcmp(row(0),"Undo Pears"));press("select");CHECK(OP("undo"));
  CHECK(!strcmp(pending_name("Bread"),"Pears") && !confirmation[0]);
  CHECK(!strcmp(ui.token,newer));CHECK(accept_page(ui.seq,"item",2,580));CHECK(!details(ref,"",false));
  press("select"); CHECK(OP("check")); CHECK(accept_page(ui.seq,"done",2,570));
  CHECK(details(newer,"Pears",true));press("back");press("down");press("select");CHECK(OP("review"));
  CHECK(accept_page(ui.seq,"cart",2,569));CHECK(!details(ref,"Pears",false));
  rearm(); CHECK(key_down("select") && held_select() && OP("undo"));CHECK(!key_up("select"));
  CHECK(!strcmp(pending_name("Carrots"),"Pears") && !confirmation[0]);
  CHECK(accept_page(ui.seq,"unknown",0,0));CHECK(!eligible() && !confirmation[0]);
  CHECK(!pending_name("Carrots"));
  sync_now();CHECK(accept_page(ui.seq,"done",EDIT_CART,555));CHECK(!details(ref,"Oat milk",false));
  press("back");press("select");CHECK(OP("undo"));
  CHECK(!strcmp(pending_name("All collected"),"Oat milk") && !confirmation[0]);
  CHECK(notice("expired","") && !pending_name("All collected"));
  sync_now(); CHECK(accept_page(ui.seq,"item",2,0));CHECK(is("expired"));
  sync_now(); CHECK(accept_page(ui.seq,"item",0,570));CHECK(!details(ref,"Pears",true));
  press("select"); CHECK(OP("sync"));
  CHECK(accept_page(ui.seq,"item",2,600));CHECK(!details(ref,"",false));
  press("select"); CHECK(OP("check")); CHECK(!notice("ready","") && OP("check"));
  CHECK(accept_page(ui.seq,"unknown",0,0));CHECK(!ui.request);
  CHECK(confirm("ABCD1234",ref));strcpy(ui.state,"confirmCart");press("select");
  CHECK(!save_failure("none",newer) && OP("approveCart"));
  CHECK(!save_failure("done",ref) && OP("approveCart"));
  CHECK(save_failure("none",ref) && is("none") && !ui.token[0] && !ui.request);
  CHECK(!notice("linked",ref));
  CHECK(confirm("ABCD1234",newer));strcpy(ui.state,"confirmCart");press("select");
  CHECK(accept_page(ui.seq,"approvedCart",false,0));press("back");
  CHECK(!save_failure("auth",newer) && OP("cancel"));
  puts("Watch checks passed");
}