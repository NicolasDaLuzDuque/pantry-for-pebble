// SPDX-License-Identifier: GPL-3.0-only
"use strict";
// In-memory read port: no browser APIs required on Emery.
module.exports = function fixture(preset,nextToken) {
  var sim = {
    account: 'demo',
    capabilities: {pantry: {version: {string: '0.41.0'}, features: ['shopping','stores','categories']}},
    session: {houseId: 3, id: 71, activeStoreId: 5, live: true, closedAt: null,
      allStores: false, stores: [{storeId: 5}], memberIds: ['demo'], listIds: [4]},
    stores: [{id: 5, name: 'Market'}],
    categories: [{id: 10, name: 'Produce'}, {id: 11, name: 'Bakery'}],
    items: [
      {id: 85, listId: 4, name: 'Pears', categoryId: 10, quantity: '3 pcs', updatedAt: 1, storeIds: [5], restock: null},
      {id: 23, listId: 4, name: 'Whole grain sourdough bread with toasted sesame and pumpkin seeds', categoryId: 11, quantity: '500 g', updatedAt: 1, storeIds: [5], restock: null},
      {id: 92, listId: 4, name: 'Oat milk', categoryId: null, quantity: '1 L', updatedAt: 1, storeIds: [], restock: null}
    ],
    cart: [{storeId: 5, items: [{id:61, listId:4, name:'Carrots', categoryId:10, quantity:'250 g', updatedAt:1, storeIds:[5]}]}]
  };
  var root = '/ocs/v2.php/apps/pantry/api', house = root+'/houses/3';
  var trip = house+'/shopping/sessions/71', routes = {};
  routes['/ocs/v2.php/cloud/user'] = {id:sim.account};
  if (!preset) sim.items.splice(1,0,
    {id:86,listId:4,name:'Limes',categoryId:10,quantity:'3',updatedAt:1,storeIds:[5]},
    {id:87,listId:4,name:'Avocado',categoryId:10,quantity:'2',updatedAt:1,storeIds:[5]});
  if (preset === 'sample') sim.items[0].name = 'Lemons';
  routes[root+'/shopping/sessions/current'] = preset === 'noTrip' ? null : sim.session;
  routes[house+'/stores'] = sim.stores;
  routes[house+'/categories'] = sim.categories;
  routes[trip+'/items'] = sim.items;
  routes[trip+'/review'] = {stores:sim.cart,uncheckedCount:sim.items.length};
  var port = {close:function(){ routes = {}; }, get:function(path, done) {
    if (!Object.prototype.hasOwnProperty.call(routes,path)) return done('invalid');
    done(null, routes[path]);
  }};
  // Only this in-memory port supports changing the local list. The network
  // reader never sees edit requests or references to a mutable server row.
  var reader = require('./client')(port,null,nextToken);
  var current, last, original=sim.items.concat(sim.cart[0].items);
  function restore(row) {
    sim.items.push(row);
    sim.items.sort(function(a,b){return original.indexOf(a)-original.indexOf(b);});
  }
  function run(op,reply,token,ref) {
    var changed = false, focus, cart = sim.cart[0].items;
    if (op === 'undo') {
      if (!current || token !== current || !last || cart[cart.length-1] !== last.row)
        return reply({State:'stale'});
      restore(cart.pop());
      focus = {item:last.row.id};
      last = null;
      op = 'sync';
    } else if (op === 'return') {
      var pick=reader.target(ref);
      if (!current || token !== current || !pick || !pick.cart || pick.blocked) return reply({State:'stale'});
      var at=0;
      while (at<cart.length && cart[at].id!==pick.id) at++;
      if (at===cart.length) return reply({State:'stale'});
      if (last && last.row===cart[at]) last=null;
      restore(cart.splice(at,1)[0]);
      focus={reviewing:true,cart:pick.next,item:pick.id,first:pick.first};
      changed=true;
      op='sync';
    } else if (op === 'check') {
      var selected = reader.target(ref);
      if (!current || token !== current || !selected || selected.cart)
        return reply({State:'stale'});
      var i = 0;
      while (i < sim.items.length && sim.items[i].id !== selected.id) i++;
      if (i === sim.items.length) return reply({State:'stale'});
      var row = sim.items.splice(i,1)[0];
      sim.cart[0].items.push(row);
      last = {row:row,title:selected.title};
      var next = sim.items[i] || sim.items[0];
      focus = {item:next && next.id,first:selected.first};
      changed = true;
      op = 'sync';
    }
    routes[trip+'/review'].uncheckedCount = sim.items.length;
    current = null;
    reader.run(op,function(page) {
      if (page.Title) {
        page.Token = current = nextToken();
        if (last) page.Undo = last.title;
        if (changed) { page.Buzz = 1; page.Ref = ref; }
      }
      reply(page);
    },focus,false,ref);
  }
  return {run:run,close:reader.close};
};
