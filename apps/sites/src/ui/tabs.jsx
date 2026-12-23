import React from 'react';
import {Tabs as RadixTabs} from 'radix-ui';
import {cn} from './utils.js';

export const Tabs=RadixTabs.Root;

export const TabsList=React.forwardRef(function TabsList({className,...props},ref){
  return <RadixTabs.List ref={ref} className={cn('inline-flex w-full min-w-0 items-center gap-1 rounded-btn border border-line bg-card-2 p-1',className)} {...props}/>;
});
TabsList.displayName='TabsList';

export const TabsTrigger=React.forwardRef(function TabsTrigger({className,...props},ref){
  return <RadixTabs.Trigger
    ref={ref}
    className={cn('inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-btn px-3 py-2 text-sm font-medium text-muted transition-[background-color,color,box-shadow] duration-150 hover:text-fg data-[state=active]:bg-card-3 data-[state=active]:text-fg data-[state=active]:shadow-soft disabled:pointer-events-none disabled:opacity-45',className)}
    {...props}
  />;
});
TabsTrigger.displayName='TabsTrigger';

export const TabsContent=React.forwardRef(function TabsContent({className,...props},ref){
  return <RadixTabs.Content ref={ref} className={cn('mt-3 min-w-0 focus-visible:outline-none',className)} {...props}/>;
});
TabsContent.displayName='TabsContent';
