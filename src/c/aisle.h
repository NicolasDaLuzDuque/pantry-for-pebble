// SPDX-License-Identifier: GPL-3.0-only
#pragma once
// Rows is a bounded, tab-delimited display window. Ref includes the scope:
// the same short alias in a replacement reader is not the same item.
typedef struct {
  char ref[58], group[41], title[49], qty[41];
  char store[41];
  bool join,blocked;
} Row;
static struct {
  Row rows[8];
  int count, pos, top;
  uint32_t total, collected, cart_start;
} aisle;
static bool part(const char **p, char *out, size_t cap, char sep) {
  size_t n = 0;
  while (**p && **p != sep) {
    if ((unsigned char)**p < 32 || n+1 >= cap) return false;
    out[n++] = *(*p)++;
  }
  out[n] = 0;
  if (**p) (*p)++;
  else if (sep) return false;
  return true;
}
static bool decimal(const char **p, uint32_t *value, char end) {
  uint32_t n=0;
  if (**p<'0' || **p>'9') return false;
  while (**p>='0' && **p<='9') {
    uint32_t d=*(*p)++-'0';
    if (n>(UINT32_MAX-d)/10) return false;
    n=n*10+d;
  }
  *value=n;
  return *(*p)++==end;
}
static bool progress(uint32_t remaining) {
  const char *p=card.progress;
  uint32_t total;
  if (is("cart")) {
    uint32_t pos;
    if (strncmp(p,"Cart ",5)) return false;
    p+=5;
    if (!decimal(&p,&pos,'/') || !decimal(&p,&total,0) || total!=remaining || !pos || pos>total) return false;
    aisle.cart_start=(pos-1+total-aisle.pos)%total;
    aisle.collected=total;
    return true;
  }
  return decimal(&p,&aisle.collected,'/') && decimal(&p,&total,' ') && !strcmp(p,"here") &&
         total>=aisle.collected && total-aisle.collected==remaining;
}
static bool parse_rows(const char *p) {
  char prefix[49]; uint32_t pos;
  if (!part(&p,prefix,sizeof prefix,'\t') || !*prefix || !decimal(&p,&pos,'\t') ||
      !decimal(&p,&aisle.total,'\n') || pos>=aisle.total || pos>=8) return false;
  aisle.pos=pos;
  aisle.top=-1;
  for (int k=0;prefix[k];k++) if (!strchr("abcdefghijklmnopqrstuvwxyz0123456789-",prefix[k])) return false;
  aisle.count=aisle.total>8 ? 8 : aisle.total;
  for (int i=0;i<aisle.count;i++) {
    Row *r=&aisle.rows[i]; char tag[10];
    if (!part(&p,tag,sizeof tag,'\t') || strlen(tag)!=9 || !strchr(is("cart")?"bcBC":"bc",tag[0]) ||
        !part(&p,r->group,sizeof r->group,'\t') || !*r->group ||
        !part(&p,r->title,sizeof r->title,'\t') || !*r->title ||
        !part(&p,r->qty,sizeof r->qty,is("cart")?'\t':i==aisle.count-1 ? 0 : '\n')) return false;
    r->store[0]=0;
    if (is("cart") && (!part(&p,r->store,sizeof r->store,i==aisle.count-1 ? 0 : '\n') || !*r->store)) return false;
    for (int k=1;k<=8;k++) if (!strchr("0123456789abcdef",tag[k])) return false;
    r->join=tag[0]=='c' || tag[0]=='C';
    r->blocked=tag[0]=='B' || tag[0]=='C';
    if (r->join && (!i || strcmp(aisle.rows[i-1].group,r->group))) return false;
    snprintf(r->ref,sizeof r->ref,"%s:%s",prefix,tag+1);
    for (int j=0;j<i;j++) if (!strcmp(r->ref,aisle.rows[j].ref)) return false;
  }
  Row *selected=&aisle.rows[aisle.pos];
  return !*p && progress(aisle.total) && !strcmp(card.title,selected->title) && !strcmp(card.qty,selected->qty) &&
    !strcmp(card.group,selected->group) && (!is("cart") || !strcmp(card.store,selected->store));
}
static Row pending_rows[3];
static int waiting, stopped;
static bool edge;
static int focus(void) { return aisle.pos; }
static bool skipped(int i) {
  for (int j=0;j<waiting;j++) if (!strcmp(aisle.rows[i].ref,pending_rows[j].ref)) return true;
  return false;
}
static int locate(const Row *row) {
  for (int i=0;i<aisle.count;i++) {
    Row *now=&aisle.rows[i];
    if (!strcmp(row->ref,now->ref) && !strcmp(row->title,now->title) &&
        !strcmp(row->qty,now->qty) && !strcmp(row->group,now->group) &&
        !strcmp(row->store,now->store) && row->blocked==now->blocked) return i;
  }
  return -1;
}
static int neighbor(int step) {
  int i=focus();
  for (int j=0;j<aisle.count;j++) {
    i+=step;
    if (i<0 || i>=aisle.count) {
      if (aisle.total>8) return -1;
      i=step>0 ? 0 : aisle.count-1;
    }
    if (!skipped(i)) return i;
  }
  return -1;
}
static void enqueue_focus(void) {
  pending_rows[waiting++]=aisle.rows[focus()];
  int next=neighbor(1);
  edge=next<0 && aisle.total>8;
  if (edge) next=neighbor(-1);
  if (next>=0) aisle.pos=next;
}
static struct {
  char action[49],store[41],undo[54];
  uint32_t collected,remaining;
} sent;
static void remember_check(void) {
  strcpy(sent.action,ui.token);
  strcpy(sent.store,card.store);
  strcpy(sent.undo,ui.undo);
  sent.collected=aisle.collected;
  sent.remaining=aisle.total;
}
static bool reconciled(const char *ref,const char *name) {
  if (strcmp(ref,pending_rows[0].ref) || !ui.token[0] || !strcmp(sent.action,ui.token)) return false;
  // A return can invalidate a named Undo, but can never create or rename one.
  if (cart() && strcmp(ui.undo,sent.undo) &&
      (eligible() || !sent.undo[0] || strcmp(sent.undo+sizeof("Undo ")-1,pending_rows[0].title))) return false;
  if (!cart() && (strcmp(name,pending_rows[0].title) || strcmp(sent.store,card.store))) return false;
  if (is("empty")) return !eligible() && waiting==1 && sent.remaining==1 && !strcmp(card.title,"Cart empty");
  if (is("item") || is("cart")) {
    if (strncmp(ref,aisle.rows[aisle.pos].ref,strlen(ref)-8)) return false;
    if (aisle.total!=sent.remaining-1 || aisle.total<(uint32_t)(waiting-1)) return false;
    for (int i=0;i<aisle.count;i++) if (!strcmp(ref,aisle.rows[i].ref)) return false;
    // Queued rows need not be consecutive. Each must still belong to the
    // newly authorized window and carry the exact same scoped ref and data.
    for (int i=1;i<waiting;i++) if (locate(&pending_rows[i])<0) return false;
  } else if (!(is("done") || is("clear")) || waiting!=1 || sent.remaining!=1 || !progress(0)) return false;
  return is("cart") || aisle.collected==sent.collected+1;
}

// Category labels may be clipped or identical. Use the supplied breaks.
static bool same_run(int a, int b) {
  while (a>b) if (!aisle.rows[a--].join) return false;
  while (b>a) if (!aisle.rows[b--].join) return false;
  return true;
}
// Prefer the selected run, then fill spare rows across category boundaries.
// In each pass look forward first and backfill without wrapping the window.
static int visible(int *indices) {
  if (waiting==aisle.count) return 0;
  if (aisle.top>=0) {
    int n=0;
    for (int i=aisle.top;i<aisle.count && n<3;i++) if (!skipped(i)) indices[n++]=i;
    if (n==3 && focus()>=indices[0] && focus()<=indices[n-1]) { aisle.top=indices[0]; return n; }
  }
  int first=focus(), last=first, count=1;
  for (int extend=0;extend<2 && count<3;extend++) {
    while (count<3 && last+1<aisle.count && (extend || aisle.rows[last+1].join))
      if (!skipped(++last)) count++;
    while (count<3 && first>0 && (extend || aisle.rows[first].join))
      if (!skipped(--first)) count++;
  }
  int n=0;
  for (int i=first;i<=last;i++) if (!skipped(i)) indices[n++]=i;
  aisle.top=indices[0];
  return n;
}
